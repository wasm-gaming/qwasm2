/**
 * The engine package's entry point: an `EngineSDK` for Quake II.
 *
 * ```js
 * import Qwasm2SDK from '@wasm-gaming/qwasm2';
 *
 * const play = await new Qwasm2SDK({ config: { aspect: '16:9' } })
 *   .assets({ pak0: () => readPak0(), pak1: …, pak2: … })
 *   .storage({ namespace: 'quake2' })          // → OPFS qwasm2/quake2/
 *   .mount(document.querySelector('#stage'))
 *   .start({ skill: 1 });                      // nothing: Quake II's demos and menu
 *
 * play.pause('menu');
 * await play.save('save1');                      // also while paused
 * play.resume('menu');
 * await play.destroy();
 * ```
 *
 * The PAKs live in memory only. Saves and `config.cfg` are restored from OPFS
 * `qwasm2/<namespace>/` before Quake II starts and copied back when they change.
 */
import {
  EnginePlayBase,
  EngineSDKBase,
  EventEmitter,
  type EngineInit,
  type EngineSDKConstructor,
  type EventsOf,
  type PayloadKind,
} from '@wasm-gaming/engine-specs';
import {
  QWASM2_SPEC,
  type Qwasm2Asset,
  type Qwasm2Assets,
  type Qwasm2Config,
  type Qwasm2Options,
  type Qwasm2Payloads,
  type Qwasm2Renderer,
  type Qwasm2Settings,
  type Qwasm2Storage,
} from './qwasm2.options.js';
import { QWASM2_CONTROLS, bindCommands, bindings, type Qwasm2Controls } from './qwasm2.controls.js';
import { pictureSize } from './qwasm2.picture.js';
import {
  AUTOSAVE,
  CONFIG_FILE,
  DEFAULT_STORAGE_NAMESPACE,
  ENGINE_ID,
  bySlot,
  checkName,
  opfsDir,
  packSave,
  parseSave,
  readFiles,
  removeSave,
  storagePath,
  toPicture,
  unpackSave,
  writeFile,
  type Bytes,
  type Qwasm2Save,
} from './qwasm2.saves.js';

export * from './qwasm2.options.js';
export * from './qwasm2.controls.js';
export { pictureSize, type Qwasm2Picture } from './qwasm2.picture.js';
export { packSave, parseSave, readSaves, removeSave, storagePath, unpackSave, type Qwasm2Save, type SaveFile } from './qwasm2.saves.js';

const PAKS = ['pak0', 'pak1', 'pak2'] as const;
const DATA_DIR = '/baseq2';
const HOME = '/qwasm2/baseq2';
const SAVES = `${HOME}/save`;
/** The game in progress, for the engine: not a slot. */
const CURRENT = 'current';
const FLUSH_INTERVAL_MS = 10_000;
const RESIZE_DELAY_MS = 100;
const RELEASE_MS = 1000;
/** Of a drag, at sensitivity 1: at the default, half a phone's screen is half a turn. */
const DEGREES_PER_PIXEL = 0.1;
const SNAPSHOT_WIDTH = 480;
/** How often to look whether an autosaved level has appeared, to take its picture. */
const PICTURE_POLL_MS = 250;
/** Of the gamepad's stick, in degrees a second: Quake II's own `joy_pitchspeed`. */
const PITCH_SPEED = 120;
/** The owner of the pause a hidden page takes on its own. */
const HIDDEN = 'visibility';

const IN_GAME = 1;
const IN_MENU = 2;
const CONSOLE = 4;
const DEMO = 8;
const ENDED = 16;
const DEAD = 32;
const CINEMATIC = 64;

/** The Emscripten module (`createQuake2`, from qwasm2.js). */
interface Qwasm2FS {
  mkdir(path: string): void;
  writeFile(path: string, data: Uint8Array | string, options?: { canOwn: boolean }): void;
  readFile(path: string): Uint8Array;
  readdir(path: string): string[];
  unlink(path: string): void;
  rmdir(path: string): void;
  stat(path: string): { mtime: Date; size: number };
  utime(path: string, atime: number, mtime: number): void;
}

interface Qwasm2Module {
  FS: Qwasm2FS;
  callMain(args: string[]): void;
  ccall(name: string, returns: string | null, types: string[], args: unknown[]): unknown;
}

type Qwasm2Factory = (overrides: Record<string, unknown>) => Promise<Qwasm2Module>;

/** What Quake II is doing. */
export interface Qwasm2Status {
  /** A level is being played. */
  inGame: boolean;
  demo: boolean;
  /** A film or a still picture: `press('attack', true)` skips it. */
  cinematic: boolean;
  /** Quake II refuses to save while dead; between levels there is nothing to save. */
  canSave: boolean;
}

async function readPak(name: string, asset: Qwasm2Asset | undefined): Promise<Uint8Array | null> {
  const value = typeof asset === 'function' ? await asset() : asset;
  if (value == null) return null;
  if (!(value instanceof Uint8Array) && !(value instanceof ArrayBuffer)) {
    throw new TypeError('qwasm2: an asset must be a Uint8Array, an ArrayBuffer or a thunk returning one');
  }
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'PACK') throw new Error(`qwasm2: ${name} is not a Quake II PAK file`);
  return bytes;
}

/**
 * The levels in a PAK. Its directory is a list of 64-byte entries: a name, a place and a length.
 */
function levelsOf(pak: Uint8Array): string[] {
  if (pak.length < 12) return [];
  const view = new DataView(pak.buffer, pak.byteOffset, pak.byteLength);
  const levels: string[] = [];
  const start = view.getUint32(4, true);
  const end = Math.min(start + view.getUint32(8, true), pak.length);
  for (let at = start; at + 64 <= end; at += 64) {
    const name = String.fromCharCode(...pak.subarray(at, at + 56)).split('\0', 1)[0]!;
    const level = /^maps\/([^/]+)\.bsp$/i.exec(name)?.[1];
    if (level) levels.push(level.toLowerCase());
  }
  return levels;
}

const within = (value: number): number => Math.max(-1, Math.min(1, value || 0));

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The console variables behind the settings. `pitchSpeed`: the gamepad's, whose sign inverts it. */
export function settingsCvars(settings: Qwasm2Settings, pitchSpeed = PITCH_SPEED): Record<string, string> {
  return {
    vid_gamma: String(settings.gamma),
    s_volume: String(settings.volume),
    sensitivity: String(settings.sensitivity),
    m_pitch: settings.invertLook ? '-0.022' : '0.022',
    joy_pitchspeed: String(settings.invertLook ? -Math.abs(pitchSpeed) : Math.abs(pitchSpeed)),
    cl_run: settings.alwaysRun ? '1' : '0',
  };
}

const SETTINGS = ['gamma', 'volume', 'sensitivity', 'invertLook', 'alwaysRun'] as const;

/** The slots with a whole saved game in them. */
const slotsIn = (FS: Qwasm2FS): string[] =>
  FS.readdir(SAVES).filter((name) => !name.startsWith('.') && name !== CURRENT && FS.readdir(`${SAVES}/${name}`).includes('server.ssv'));

const filesOf = (FS: Qwasm2FS, slot: string): string[] => FS.readdir(`${SAVES}/${slot}`).filter((name) => !name.startsWith('.'));

/** Changes when any file of the saved game does. */
const mark = (FS: Qwasm2FS, slot: string): string =>
  filesOf(FS, slot).map((name) => {
    const { size, mtime } = FS.stat(`${SAVES}/${slot}/${name}`);
    return `${name}:${size}:${mtime.getTime()}`;
  }).join();

/** The live engine: one booted Quake II and its session. */
export class Qwasm2Play extends EnginePlayBase<Qwasm2Payloads> {
  #module: Qwasm2Module | null = null;
  #destroyed = false;
  /** Quake II left through its own menu, or died: nothing more can be asked of it. */
  #ended = false;
  #pauseOwner: string | null = null;

  #canvas: HTMLCanvasElement | null = null;
  #ownsCanvas = false;
  #box: HTMLElement | null = null;
  #boxObserver: ResizeObserver | null = null;
  #resizeTimer: ReturnType<typeof setTimeout> | undefined;

  #namespace = DEFAULT_STORAGE_NAMESPACE;
  #storagePath = `${ENGINE_ID}/${DEFAULT_STORAGE_NAMESPACE}`;
  #persist = true;
  #flushTimer: ReturnType<typeof setInterval> | undefined;
  #flushing: Promise<void> = Promise.resolve();
  /** `config.cfg` as it is in OPFS. */
  #storedConfig: Uint8Array | undefined;
  /** What each saved game was when it was last stored, by slot ({@link mark}). */
  #storedMarks = new Map<string, string>();
  /** The level autosaved is not on the screen yet: its picture is still to be taken. */
  #pictureTimer: ReturnType<typeof setInterval> | undefined;
  /** The picture of each saved game, by slot. */
  #pictures = new Map<string, Blob>();

  #levels = new Set<string>();
  #config: Required<Omit<Qwasm2Config, 'jsUrl' | 'wasmUrl'>> & Qwasm2Config = defaults();
  #controls: Qwasm2Controls | null = null;
  #bound = bindings();
  /** Capture the mouse once the game goes on, or once the browser has let it go. */
  #recapture = false;
  /** Until when a release is the one this SDK asked for: the browser takes its time to do it. */
  #releasingUntil = 0;
  #wasCaptured = false;
  #asking = false;
  #usesMouse = true;

  #onVisibility = (): void => {
    // Without frames Quake II would repeat its last tenth of a second of sound.
    if (document.visibilityState === 'hidden') this.pause(HIDDEN);
    else this.resume(HIDDEN);
  };
  #onPageHide = (): void => void this.flushSaves();
  #onPointerDown = (): void => {
    if (!this.#pauseOwner) this.capturePointer();
  };
  #onPointerLock = (): void => {
    const captured = this.pointerCaptured;
    // Chromium also says "let go" when a second request meets a pending one: nothing changed
    if (captured === this.#wasCaptured) return;
    this.#wasCaptured = captured;
    // Quake II lets go of it by itself for its own menu and console
    const byPlayer = !captured && !this.#releasing && !(this.#bits & (IN_MENU | CONSOLE));
    // not on a capture: SDL asks for the mouse again before the browser has let it go
    if (!captured) this.#releasingUntil = 0;
    if (captured && this.#pauseOwner) {
      // asked for before the pause, and granted after it
      this.#recapture = true;
      this.#releasePointer();
      return;
    }
    this.emit('pointer', { captured, byPlayer });
    if (!captured && !byPlayer && !this.#pauseOwner && this.#recapture) this.capturePointer();
  };

  constructor(init?: EngineInit<Qwasm2Payloads>, events?: EventEmitter<EventsOf<Qwasm2Payloads>>) {
    super(QWASM2_SPEC, init, events);
  }

  get namespace(): string {
    return this.#namespace;
  }

  /** Where this session's files live, relative to the OPFS root: `qwasm2/<namespace>`. */
  get storagePath(): string {
    return this.#storagePath;
  }

  get pausedBy(): string | null {
    return this.#pauseOwner;
  }

  /** What is drawing, once started: `soft` too when there was no WebGL 2 for `gles3`. */
  get renderer(): Qwasm2Renderer | null {
    return this.#live ? (this.#call('web_get_cvar', 'vid_renderer') as Qwasm2Renderer) : null;
  }

  /** The levels in the player's PAK files, for `start({ map })`. */
  get levels(): string[] {
    return [...this.#levels].sort();
  }

  get status(): Qwasm2Status {
    const bits = this.#bits;
    const inGame = (bits & IN_GAME) !== 0;
    return { inGame, demo: (bits & DEMO) !== 0, cinematic: (bits & CINEMATIC) !== 0, canSave: inGame && !(bits & (ENDED | DEAD)) };
  }

  get #bits(): number {
    return this.#live ? (this.#call('web_status') as number) : 0;
  }

  /**
   * Freeze the game and its sound. The first caller owns the pause; only that owner's
   * {@link resume} lifts it. A hidden page pauses itself, as `'visibility'`.
   */
  pause(owner = 'host'): void {
    if (!this.#live) return;
    if (this.#pauseOwner) {
      // the host's pause outlives the page's own
      if (this.#pauseOwner !== HIDDEN || owner === HIDDEN) return;
      this.#pauseOwner = owner;
      this.emit('pause', { owner });
      return;
    }
    this.#pauseOwner = owner;
    this.#recapture = this.pointerCaptured;
    this.#releasePointer();
    this.#call('web_pause', 1);
    void this.flushSaves();
    this.emit('pause', { owner });
  }

  resume(owner = 'host'): void {
    if (!this.#live || this.#pauseOwner !== owner) return;
    this.#pauseOwner = null;
    this.#call('web_pause', 0);
    if (this.#recapture) this.capturePointer();
    this.emit('resume', { owner });
  }

  get pointerCaptured(): boolean {
    return this.#canvas !== null && document.pointerLockElement === this.#canvas;
  }

  /**
   * Give the mouse to the game. A click on the picture does it too. Browsers only allow it
   * from a player's gesture, and not right after Escape: a refusal is not an error.
   */
  capturePointer(): void {
    if (!this.#canvas || !this.#usesMouse) return;
    if (this.pointerCaptured) {
      this.#recapture = this.#releasing;
      return;
    }
    this.#recapture = false;
    this.#canvas.focus({ preventScroll: true });
    if (this.#asking) return;
    const asked = this.#canvas.requestPointerLock?.() as Promise<void> | undefined;
    if (!asked?.finally) return; // older browsers answer with the event alone
    this.#asking = true;
    asked.catch(() => {}).finally(() => (this.#asking = false));
  }

  /** `false`: played by touch, there is no mouse to capture. */
  useMouse(yes: boolean): void {
    this.#usesMouse = yes;
    if (this.#live) this.#call('web_use_mouse', yes ? 1 : 0);
  }

  /**
   * Rebind the controls (ids from `QWASM2_CONTROLS`): physical keys (`KeyboardEvent.code`) and
   * gamepad buttons (standard mapping). What is left out goes back to its default. Live.
   * Never called, the bindings are those of Quake II's own menu.
   */
  setControls(controls: Qwasm2Controls): void {
    this.#controls = controls;
    const next = bindings(controls);
    if (this.#live) for (const line of bindCommands(next, this.#bound)) this.#command(line);
    this.#bound = next;
  }

  /**
   * Walk, for controls a page draws itself: -1 to 1 to the right and forward, and it goes on
   * until told otherwise. `move(0, 0)` stops.
   */
  move(right: number, forward: number): void {
    if (this.#live) this.#call('web_move', within(right), within(forward));
  }

  /** Turn the view by a drag of so many CSS pixels, with the player's sensitivity. */
  look(right: number, down: number): void {
    if (!this.#live || this.#pauseOwner) return;
    const degrees = DEGREES_PER_PIXEL * this.#config.sensitivity;
    this.#call('web_look', right * degrees, down * degrees * (this.#config.invertLook ? -1 : 1));
  }

  /** Hold or let go of a control (ids from `QWASM2_CONTROLS`), whatever key it is on. */
  press(control: string, down: boolean): void {
    const command = QWASM2_CONTROLS.find(({ id }) => id === control)?.command;
    if (!command) throw new Error(`qwasm2: there is no control "${control}"`);
    if (!this.#live) return;
    if (down) this.#command(command);
    else if (command.startsWith('+')) this.#command(`-${command.slice(1)}`);
  }

  /** The saved games, the autosave first. */
  listSaves(): Qwasm2Save[] {
    const FS = this.#module?.FS;
    if (!FS) return [];
    return slotsIn(FS)
      .map((slot) => {
        const path = `${SAVES}/${slot}/server.ssv`;
        return parseSave(slot, FS.readFile(path), FS.stat(path).mtime, this.#pictures.get(slot) ?? null);
      })
      .filter((save) => save !== null)
      .sort(bySlot);
  }

  /** Save the game, also while paused. Settles once it is stored. `save0` is the engine's own. */
  async save(slot: string): Promise<Qwasm2Save> {
    checkName('slot', slot);
    if (slot === AUTOSAVE || slot === CURRENT) throw new Error(`qwasm2: "${slot}" is the engine's own`);
    if (!this.status.canSave) throw new Error('qwasm2: there is no game to save now');
    this.#command(`save ${slot}`, true);
    await this.flushSaves(); // which takes the picture
    const saved = this.listSaves().find((save) => save.slot === slot);
    if (!saved) throw new Error(`qwasm2: Quake II did not save "${slot}"`);
    return saved;
  }

  /** The picture as it is now, as a small JPEG; also while paused. */
  async snapshot(): Promise<Blob | null> {
    const canvas = this.#canvas;
    if (!canvas || !this.#live) return null;
    const small = document.createElement('canvas');
    small.width = SNAPSHOT_WIDTH;
    small.height = Math.round((SNAPSHOT_WIDTH * canvas.height) / canvas.width);
    // Drawn and read in one go: a WebGL canvas is empty once the browser has shown it.
    this.#call('web_redraw');
    small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
    return new Promise((done) => small.toBlob(done, 'image/jpeg', 0.8));
  }

  /** Close Quake II's own menu or console, if open. */
  closeMenu(): void {
    if (this.#live) this.#call('web_play');
  }

  get #releasing(): boolean {
    return performance.now() < this.#releasingUntil;
  }

  #releasePointer(): void {
    if (!this.pointerCaptured) return;
    this.#releasingUntil = performance.now() + RELEASE_MS;
    document.exitPointerLock();
  }

  /** Load a saved game. If paused, it happens on resume. */
  load(slot: string): void {
    this.#checkSave(slot);
    this.#begin({ load: slot });
  }

  async deleteSave(slot: string): Promise<void> {
    this.#checkSave(slot);
    const FS = this.#module!.FS;
    for (const name of filesOf(FS, slot)) FS.unlink(`${SAVES}/${slot}/${name}`);
    FS.rmdir(`${SAVES}/${slot}`);
    // after a write in progress, which would bring it back
    this.#flushing = this.#flushing.then(async () => {
      this.#storedMarks.delete(slot);
      this.#pictures.delete(slot);
      if (this.#persist) await removeSave(this.#namespace, slot);
    });
    await this.#flushing;
  }

  /** Copy what changed to OPFS `qwasm2/<namespace>/`; emits `saves`. */
  flushSaves(): Promise<void> {
    if (this.#live) {
      this.#readSettings();
      this.#call('web_write_config');
    }
    return this.#store();
  }

  // ---- Contract hooks ----

  protected override mounted(target: HTMLElement): void {
    if (this.#canvas) {
      // moved: the engine keeps drawing on the canvas it started with
      if (!this.#ownsCanvas || target instanceof HTMLCanvasElement) throw new Error('qwasm2: a running engine cannot change canvas');
      target.appendChild(this.#canvas);
      this.#box = target;
    } else if (target instanceof HTMLCanvasElement) {
      this.#canvas = target;
      this.#box = target;
    } else {
      this.#canvas = document.createElement('canvas');
      this.#ownsCanvas = true;
      this.#box = target;
      target.appendChild(this.#canvas);
    }
    // SDL2 finds its window with querySelector('#canvas').
    this.#canvas.id = 'canvas';
    this.#canvas.tabIndex = 0;
    this.#canvas.style.outline = 'none';
    if (this.#ownsCanvas) this.#canvas.style.display = 'block';
    this.#canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.#boxObserver?.disconnect();
    this.#boxObserver = new ResizeObserver(() => this.#fit());
    this.#boxObserver.observe(this.#box);
  }

  protected override async open(options: Qwasm2Options): Promise<void> {
    if (this.#destroyed || this.#ended) throw new Error('qwasm2: this engine has ended; start another one on a new page (or iframe)');
    if (options.map !== undefined) checkName('level', options.map);
    if (options.load !== undefined) checkName('slot', options.load);
    if (options.skill !== undefined && ![0, 1, 2, 3].includes(options.skill)) throw new Error('qwasm2: skill goes from 0 to 3');
    if (!this.#module) return this.#boot(options);
    this.#checkLevel(options.map);
    if (options.load !== undefined) this.#checkSave(options.load);
    this.#begin(options);
    if (this.#pauseOwner && this.#pauseOwner !== HIDDEN) this.resume(this.#pauseOwner);
  }

  protected override patched(kind: PayloadKind, patch: object): void {
    if (kind !== 'config') return;
    const given = Object.entries(patch).filter(([, value]) => value !== undefined);
    Object.assign(this.#config, Object.fromEntries(given));
    if ('renderFilter' in patch) this.#applyFilter();
    if ('aspect' in patch || 'resolution' in patch) this.#fit();
    if (this.#live && SETTINGS.some((key) => key in patch)) {
      for (const [name, value] of Object.entries(settingsCvars(this.#config, this.#read('joy_pitchspeed')))) this.#setCvar(name, value);
    }
  }

  protected override async close(): Promise<void> {
    clearInterval(this.#flushTimer);
    clearInterval(this.#pictureTimer);
    clearTimeout(this.#resizeTimer);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    document.removeEventListener('pointerlockchange', this.#onPointerLock);
    window.removeEventListener('pagehide', this.#onPageHide);
    this.#canvas?.removeEventListener('mousedown', this.#onPointerDown);
    this.#boxObserver?.disconnect();
    this.#boxObserver = null;
    if (this.pointerCaptured) document.exitPointerLock();
    if (this.#live) this.#call('web_pause', 1);
    await this.flushSaves();
    if (this.#live) this.#call('web_close');
    this.#destroyed = true;
    if (this.#ownsCanvas) this.#canvas?.remove();
    this.#canvas = null;
    this.#module = null;
    this.#pauseOwner = null;
  }

  // ---- Boot ----

  async #boot(options: Qwasm2Options): Promise<void> {
    const canvas = this.#canvas;
    if (!canvas) throw new Error('qwasm2: mount() an element (or a canvas) before start()');
    const config = await this.#values<Qwasm2Config>('config');
    const assets = await this.#values<Qwasm2Assets>('assets');
    const storage = await this.#values<Qwasm2Storage>('storage');
    this.patched('config', config);

    const paks: Uint8Array[] = [];
    for (const name of PAKS) {
      const pak = await readPak(name, assets[name]);
      if (!pak && name === 'pak0') throw new Error('qwasm2: no pak0.pak: hand it over as assets.pak0 (bytes or a thunk)');
      if (pak) paks.push(pak);
    }
    this.#levels = new Set(paks.flatMap(levelsOf));
    this.#checkLevel(options.map);

    const resolved = storagePath(ENGINE_ID, storage.namespace);
    this.#namespace = resolved.namespace;
    this.#storagePath = resolved.path;
    this.#persist = storage.persist !== null;
    const dir = this.#persist ? await opfsDir(this.#storagePath, false) : null;
    const kept = dir ? await readFiles(dir) : new Map<string, Bytes>();
    if (options.load !== undefined && !kept.has(`${options.load}.tar`)) {
      throw new Error(`qwasm2: there is no saved game "${options.load}"`);
    }

    const jsUrl = config.jsUrl ?? new URL('./qwasm2.js', import.meta.url).href;
    const wasmUrl = config.wasmUrl ?? new URL('./qwasm2.wasm', import.meta.url).href;
    const { default: createQuake2 } = (await import(/* @vite-ignore */ jsUrl)) as { default: Qwasm2Factory };

    let started = false;
    let fatal: Error | null = null;
    const fail = (message: string): void => {
      if (this.#ended) return;
      this.#ended = true;
      fatal = new Error(`qwasm2: ${message}`);
      if (started) this.emit('error', fatal);
    };
    const Module = await createQuake2({
      canvas,
      locateFile: (path: string) => (path === 'qwasm2.wasm' ? wasmUrl : new URL(path, jsUrl).href),
      print: (text: string) => console.log('[qwasm2]', text),
      printErr: (text: string) => console.warn('[qwasm2]', text),
      onAbort: (what: unknown) => fail(`aborted: ${String(what)}`),
      onFatal: (message: string) => fail(message.trim()),
      onPersist: () => void this.#store(),
      onQuit: () => {
        this.#ended = true;
        void this.#store();
        this.emit('quit');
      },
    });

    for (const path of [DATA_DIR, '/qwasm2', HOME, SAVES]) Module.FS.mkdir(path);
    // numbered without gaps: Quake II stops looking at the first one missing
    // and not copied: the full game's is 180 MB, and a phone has little to spare
    paks.forEach((pak, i) => Module.FS.writeFile(`${DATA_DIR}/pak${i}.pak`, pak, { canOwn: true }));
    for (const [name, bytes] of kept) this.#restore(Module.FS, name, bytes);
    Module.FS.writeFile(`${HOME}/autoexec.cfg`, this.#autoexec());

    const { width, height } = this.#layout();
    const settings = { vid_renderer: config.renderer ?? 'gles3', r_mode: -1, r_customwidth: width, r_customheight: height };
    const args = [
      ...Object.entries(settings).flatMap(([name, value]) => ['+set', name, String(value)]),
      ...startCommands(options).flatMap((line) => `+${line}`.split(' ')),
    ];
    try {
      Module.callMain(args);
    } catch (error) {
      // how Emscripten leaves main() once the frames are set up
      if (error !== 'unwind') fail(error instanceof Error ? error.message : String(error));
    }
    if (fatal) throw fatal;
    this.#module = Module;
    started = true;

    this.#applyFilter();
    this.#layout();
    canvas.focus({ preventScroll: true });
    canvas.addEventListener('mousedown', this.#onPointerDown);
    document.addEventListener('pointerlockchange', this.#onPointerLock);
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('pagehide', this.#onPageHide);
    this.#flushTimer = setInterval(() => void this.flushSaves(), FLUSH_INTERVAL_MS);
    if (document.visibilityState === 'hidden') this.pause(HIDDEN);
  }

  async #values<T>(kind: PayloadKind): Promise<T> {
    const described = (await this[kind]()) as Record<string, { value: unknown }>;
    return Object.fromEntries(Object.entries(described).map(([key, { value }]) => [key, value])) as T;
  }

  /** What Quake II runs after its own `default.cfg` and the player's `config.cfg`. */
  #autoexec(): string {
    const saved = this.#storedConfig ? new TextDecoder('latin1').decode(this.#storedConfig) : null;
    const pitchSpeed = Number(/^set joy_pitchspeed "([^"]+)"/m.exec(saved ?? '')?.[1] ?? PITCH_SPEED);
    const lines = Object.entries(settingsCvars(this.#config, pitchSpeed)).map(([name, value]) => `set ${name} "${value}"`);
    lines.push(`set in_grab ${this.#usesMouse ? 2 : 0}`);
    if (!saved) {
      lines.push('set crosshair 1', 'set freelook 1', 'set lookspring 0');
      lines.push('unbind CTRL', 'unbind ALT', 'bind MOUSE1 +attack', 'bind MOUSE2 +moveup');
      lines.push('bind MWHEELUP weapprev', 'bind MWHEELDOWN weapnext');
    }
    if (!saved || this.#controls) lines.push(...bindCommands(bindings(this.#controls ?? {})));
    return `${lines.join('\n')}\n`;
  }

  // ---- Talking to Quake II ----

  get #live(): boolean {
    return this.#module !== null && !this.#ended;
  }

  #call(name: string, ...args: (number | string)[]): unknown {
    const returns = name === 'web_get_cvar' ? 'string' : 'number';
    return this.#module!.ccall(name, returns, args.map((arg) => (typeof arg === 'string' ? 'string' : 'number')), args);
  }

  #command(line: string, now = false): void {
    this.#call('web_command', line, now ? 1 : 0);
  }

  #setCvar(name: string, value: string): void {
    this.#call('web_set_cvar', name, value);
  }

  #read(name: string): number {
    return Number(this.#call('web_get_cvar', name));
  }

  #begin(options: Qwasm2Options): void {
    this.#call('web_play');
    const lines = startCommands(options);
    for (const line of lines.length ? lines : ['d1']) this.#command(line);
  }

  #checkLevel(map: string | undefined): void {
    if (map !== undefined && !this.#levels.has(map)) throw new Error(`qwasm2: these PAK files have no level "${map}"`);
  }

  #checkSave(slot: string): void {
    checkName('slot', slot);
    if (!this.#live) throw new Error('qwasm2: the engine is not running');
    if (!slotsIn(this.#module!.FS).includes(slot)) throw new Error(`qwasm2: there is no saved game "${slot}"`);
  }

  /** The settings changed in Quake II's own menu, taken into `config()`. */
  #readSettings(): void {
    const read = (name: string): number => Math.round(this.#read(name) * 100) / 100;
    const now: Qwasm2Settings = {
      gamma: read('vid_gamma'),
      volume: read('s_volume'),
      sensitivity: read('sensitivity'),
      invertLook: this.#read('m_pitch') < 0,
      alwaysRun: this.#read('cl_run') !== 0,
    };
    const changed = Object.fromEntries(SETTINGS.filter((key) => now[key] !== this.#config[key]).map((key) => [key, now[key]]));
    if (Object.keys(changed).length === 0) return;
    void this.config(changed);
    this.emit('settings', changed);
  }

  // ---- Files ----

  /** A file from OPFS, to where Quake II looks for it. */
  #restore(FS: Qwasm2FS, name: string, bytes: Bytes): void {
    const slot = name.slice(0, -4);
    if (name === CONFIG_FILE) {
      FS.writeFile(`${HOME}/${name}`, bytes);
      this.#storedConfig = bytes;
    } else if (name.endsWith('.jpg')) {
      this.#pictures.set(slot, toPicture(bytes)!);
    } else {
      const { files, savedAt } = unpackSave(bytes);
      FS.mkdir(`${SAVES}/${slot}`);
      for (const file of files) {
        FS.writeFile(`${SAVES}/${slot}/${file.name}`, file.bytes);
        FS.utime(`${SAVES}/${slot}/${file.name}`, savedAt.getTime(), savedAt.getTime());
      }
      this.#storedMarks.set(slot, mark(FS, slot));
    }
  }

  /** One write at a time, each with the files as they are when its turn comes. */
  #store(): Promise<void> {
    this.#flushing = this.#flushing.then(() => this.#write()).catch((error) => {
      console.warn('[qwasm2] could not store the saved games', error);
    });
    return this.#flushing;
  }

  async #write(): Promise<void> {
    const FS = this.#module?.FS;
    if (!FS) return;
    const written: string[] = [];
    // all of them are read before the first wait: the engine may go on and change them
    const configPath = `${HOME}/${CONFIG_FILE}`;
    const config = FS.readdir(HOME).includes(CONFIG_FILE) ? new Uint8Array(FS.readFile(configPath)) : null;
    const saves = slotsIn(FS)
      .map((slot) => ({ slot, now: mark(FS, slot) }))
      .filter(({ slot, now }) => this.#storedMarks.get(slot) !== now)
      .map(({ slot, now }) => {
        const files = filesOf(FS, slot).map((name) => ({ name, bytes: FS.readFile(`${SAVES}/${slot}/${name}`) }));
        return { slot, now, tar: packSave(slot, files, FS.stat(`${SAVES}/${slot}/server.ssv`).mtime) };
      });
    const configChanged = config !== null && config.length > 0 && !sameBytes(this.#storedConfig, config);
    if (!configChanged && saves.length === 0) return;

    const visible = this.status.inGame;
    const picture = saves.length && visible ? await this.snapshot() : null;
    const dir = this.#persist ? await opfsDir(this.#storagePath, true) : null;
    if (this.#persist && !dir) return;
    if (configChanged) {
      if (dir) await writeFile(dir, CONFIG_FILE, config);
      this.#storedConfig = config;
      written.push(CONFIG_FILE);
    }
    for (const { slot, now, tar } of saves) {
      if (dir) await writeFile(dir, `${slot}.tar`, tar);
      this.#storedMarks.set(slot, now);
      written.push(`${slot}.tar`);
      await this.#setPicture(dir, slot, picture);
      if (!picture && slot === AUTOSAVE) this.#awaitPicture();
    }
    if (dir) this.emit('saves', { files: written });
  }

  async #setPicture(dir: FileSystemDirectoryHandle | null, slot: string, picture: Blob | null): Promise<void> {
    if (picture) {
      this.#pictures.set(slot, picture);
      if (dir) await writeFile(dir, `${slot}.jpg`, new Uint8Array(await picture.arrayBuffer()));
    } else {
      this.#pictures.delete(slot);
      await dir?.removeEntry(`${slot}.jpg`).catch(() => {});
    }
  }

  /** Quake II autosaves before it draws the level: the picture comes when there is one. */
  #awaitPicture(): void {
    clearInterval(this.#pictureTimer);
    this.#pictureTimer = setInterval(() => {
      if (this.#live && !this.status.inGame) return;
      clearInterval(this.#pictureTimer);
      this.#flushing = this.#flushing.then(async () => {
        if (!this.#live || !slotsIn(this.#module!.FS).includes(AUTOSAVE)) return;
        const picture = await this.snapshot();
        const dir = this.#persist ? await opfsDir(this.#storagePath, true) : null;
        if (!picture) return;
        await this.#setPicture(dir, AUTOSAVE, picture);
        if (dir) this.emit('saves', { files: [`${AUTOSAVE}.jpg`] });
      }).catch((error) => console.warn('[qwasm2] could not store a picture', error));
    }, PICTURE_POLL_MS);
  }

  // ---- Picture ----

  #applyFilter(): void {
    if (this.#canvas) this.#canvas.style.imageRendering = this.#config.renderFilter === 'pixelated' ? 'pixelated' : 'auto';
  }

  /** Sizes the canvas on the page, and says how large the picture should be. */
  #layout(): { width: number; height: number } {
    const box = this.#box?.getBoundingClientRect() ?? { width: 0, height: 0 };
    const aspect = this.#ownsCanvas ? this.#config.aspect : 'window';
    const picture = pictureSize(box, globalThis.devicePixelRatio || 1, aspect, this.#config.resolution, this.renderer ?? this.#config.renderer);
    if (this.#canvas && this.#ownsCanvas) {
      this.#canvas.style.width = `${picture.cssWidth}px`;
      this.#canvas.style.height = `${picture.cssHeight}px`;
    }
    return picture;
  }

  #fit(): void {
    if (!this.#live) return;
    this.#layout();
    // Quake II restarts its renderer for each size (a quarter of a second): once, when a window stops changing
    clearTimeout(this.#resizeTimer);
    this.#resizeTimer = setTimeout(() => {
      if (!this.#live) return;
      const { width, height } = this.#layout();
      if (this.#canvas!.width !== width || this.#canvas!.height !== height) this.#call('web_set_size', width, height);
      this.#layout();
    }, RESIZE_DELAY_MS);
  }
}

function defaults(): Required<Omit<Qwasm2Config, 'jsUrl' | 'wasmUrl'>> {
  const { renderer, aspect, resolution, renderFilter, gamma, volume, sensitivity, invertLook, alwaysRun } = QWASM2_SPEC.config;
  return {
    renderer: renderer.default!,
    aspect: aspect.default!,
    resolution: resolution.default!,
    renderFilter: renderFilter.default!,
    gamma: gamma.default!,
    volume: volume.default!,
    sensitivity: sensitivity.default!,
    invertLook: invertLook.default!,
    alwaysRun: alwaysRun.default!,
  };
}

function startCommands({ load, map, skill }: Qwasm2Options): string[] {
  if (load !== undefined) return [`load ${load}`];
  if (map === undefined && skill === undefined) return [];
  // the difficulty cannot change while a game is on; "newgame" is the game's own, with its film
  return ['killserver', 'set deathmatch 0', 'set coop 0', ...(skill === undefined ? [] : [`set skill ${skill}`]), map === undefined ? 'newgame' : `map ${map}`];
}

/** The factory a host constructs: static identity, the configuration chain, `start()`. */
export class Qwasm2SDK extends EngineSDKBase<Qwasm2Payloads> {
  static readonly id = ENGINE_ID;
  /** Kept in step with package.json by `node scripts/sync-version.mjs`. */
  static readonly version = '0.2.0';
  static readonly name = 'Quake II';
  static readonly description =
    'Quake II (Yamagi Quake II, through Qwasm2) compiled to WebAssembly. Ships none of the game: the player provides its PAK files, and they never leave their browser.';

  protected override createPlay(
    init: EngineInit<Qwasm2Payloads>,
    events: EventEmitter<EventsOf<Qwasm2Payloads>>,
  ): Qwasm2Play {
    return new Qwasm2Play(init, events);
  }
}

/** The conformance line: if this class stops satisfying the contract, `make test` fails. */
export const QWASM2_ENGINE: EngineSDKConstructor<Qwasm2Payloads> = Qwasm2SDK;

export default Qwasm2SDK;
