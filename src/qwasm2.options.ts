/**
 * What Quake II accepts, as types and as data.
 *
 * The four payloads of the wasm-gaming engine contract, closed for this engine, and
 * {@link QWASM2_SPEC}: the same thing as data the contract's base class reads. Every
 * default lives there and nowhere else.
 */
import type { EnginePayloads, EngineSpec } from '@wasm-gaming/engine-specs';

/** Bytes, or a thunk that produces them only when the engine actually needs them. */
export type Qwasm2Asset =
  | Uint8Array
  | ArrayBuffer
  | null
  | (() => Uint8Array | ArrayBuffer | null | Promise<Uint8Array | ArrayBuffer | null>);

export type Qwasm2Aspect = 'window' | '16:9' | '4:3';
/** Lines of the picture; `auto` follows the window up to what the renderer can draw smoothly. */
export type Qwasm2Resolution = 'auto' | 240 | 480 | 720 | 1080 | 'native';

/** `gles3` draws with the graphics card (WebGL 2); `soft`, on the processor, as in 1997. */
export type Qwasm2Renderer = 'gles3' | 'soft';

export interface Qwasm2Config {
  /** Without WebGL 2, `gles3` becomes `soft`: `play.renderer` says which one is drawing. */
  renderer?: Qwasm2Renderer;
  aspect?: Qwasm2Aspect;
  resolution?: Qwasm2Resolution;
  renderFilter?: 'smooth' | 'pixelated';
  /** Quake II's `vid_gamma`: 1 is the original, higher is brighter. */
  gamma?: number;
  volume?: number;
  sensitivity?: number;
  /** Mouse and gamepad. */
  invertLook?: boolean;
  /** Run without the run key, which then walks. */
  alwaysRun?: boolean;
  /** Emscripten glue URL. Defaults to `./qwasm2.js` next to the SDK. */
  jsUrl?: string;
  /** WASM URL. Defaults to `./qwasm2.wasm` next to the SDK. */
  wasmUrl?: string;
}

/** How a session starts. With nothing, as Quake II does: its demos and its menu. */
export interface Qwasm2Options {
  /** A saved game, by slot (`save0` is the autosave; `save1`…, `quick`). */
  load?: string;
  /** A level (`base1`, `jail1`…). */
  map?: string;
  /** 0 easy, 1 medium, 2 hard, 3 nightmare. On its own, a new game with its opening film. */
  skill?: number;
}

export interface Qwasm2Assets {
  /** `pak0.pak`: the demo's, or the full game's. Required to start. */
  pak0?: Qwasm2Asset;
  /** `pak1.pak` and `pak2.pak`: what the 3.20 update added. */
  pak1?: Qwasm2Asset;
  pak2?: Qwasm2Asset;
}

export interface Qwasm2Storage {
  /**
   * Folder for this game's files inside the engine's own: OPFS `qwasm2/<namespace>/`.
   * Segments are cleaned; `play.storagePath` gives the result.
   */
  namespace?: string;
  /** `null` keeps nothing. */
  persist?: 'opfs' | null;
}

/** The settings a player can also change in Quake II's own menus. */
export type Qwasm2Settings = Required<Pick<Qwasm2Config, 'gamma' | 'volume' | 'sensitivity' | 'invertLook' | 'alwaysRun'>>;

export interface Qwasm2Events {
  /** Files written to `qwasm2/<namespace>/`: `<slot>.tar`, `config.cfg`. */
  saves: { files: string[] };
  /** The player changed settings in Quake II's own menu; `config()` already has them. */
  settings: Partial<Qwasm2Settings>;
  /**
   * The mouse was captured by the game, or let go. `byPlayer`: with Escape, by the browser's
   * rule, or by going to another window; not by a pause.
   */
  pointer: { captured: boolean; byPlayer: boolean };
  /** The player left through Quake II's menu: the engine has stopped, `destroy()` it. */
  quit: void;
}

export interface Qwasm2Payloads extends EnginePayloads {
  config: Qwasm2Config;
  options: Qwasm2Options;
  assets: Qwasm2Assets;
  storage: Qwasm2Storage;
  events: Qwasm2Events;
}

const steps = (from: number, to: number, step: number): number[] =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => +(from + i * step).toFixed(2));

// The steps of Quake II's own sliders, so that a value set there is one of these.
const GAMMAS = steps(1, 2, 0.1);
const VOLUMES = steps(0, 1, 0.1);

export const QWASM2_SPEC: EngineSpec<Qwasm2Payloads> = {
  config: {
    renderer: {
      default: 'gles3',
      enum: ['gles3', 'soft'],
      live: false,
      description: 'What draws: WebGL 2, or the processor. Fixed once started.',
      label: { en: 'Graphics', es: 'Gráficos' },
      group: 'video',
      valueLabels: [{ en: 'Graphics card', es: 'Tarjeta gráfica' }, { en: 'Classic (processor)', es: 'Clásicos (procesador)' }],
    },
    aspect: {
      default: 'window',
      enum: ['window', '16:9', '4:3'],
      live: true,
      description: 'Shape of the picture. Wider shows more to the sides, nothing is stretched.',
      label: { en: 'Screen shape', es: 'Formato de pantalla' },
      group: 'video',
      valueLabels: [{ en: 'Fill the window', es: 'Llenar la ventana' }, '16:9', '4:3'],
    },
    resolution: {
      default: 'auto',
      enum: ['auto', 240, 480, 720, 1080, 'native'],
      live: true,
      description: 'Lines Quake II draws: fewer run faster.',
      label: { en: 'Resolution', es: 'Resolución' },
      group: 'video',
      valueLabels: [{ en: 'Automatic', es: 'Automática' }, '240p', '480p', '720p', '1080p', { en: 'Highest', es: 'Máxima' }],
    },
    renderFilter: {
      default: 'smooth',
      enum: ['pixelated', 'smooth'],
      live: true,
      description: "Scaling: crisp pixels or the browser's smoothing (CSS image-rendering on the canvas).",
      label: { en: 'Smoothing', es: 'Suavizado' },
      group: 'video',
      valueLabels: [
        { en: 'Sharp pixels', es: 'Píxeles nítidos' },
        { en: 'Smooth', es: 'Suavizado' },
      ],
    },
    gamma: {
      default: 1.6,
      enum: GAMMAS,
      live: true,
      description: "Quake II's gamma: 1 is the original, higher is brighter.",
      label: { en: 'Brightness', es: 'Brillo' },
      group: 'video',
      valueLabels: GAMMAS.map((_, i) => String(i)),
    },
    volume: {
      default: 0.7,
      enum: VOLUMES,
      live: true,
      description: 'Volume of the game, 0 to 1.',
      label: { en: 'Volume', es: 'Volumen' },
      group: 'audio',
      valueLabels: VOLUMES.map((v) => `${Math.round(v * 100)}%`),
    },
    sensitivity: {
      default: 4,
      enum: steps(1, 11, 0.5),
      live: true,
      description: 'How far the view turns with the mouse, or with a finger.',
      label: { en: 'Mouse and touch sensitivity', es: 'Sensibilidad del ratón y táctil' },
      group: 'controls',
    },
    invertLook: {
      default: false,
      enum: [false, true],
      live: true,
      description: 'Invert looking up and down, with the mouse, the gamepad and by touch.',
      label: { en: 'Invert look', es: 'Invertir la vista' },
      group: 'controls',
      valueLabels: [{ en: 'No', es: 'No' }, { en: 'Yes', es: 'Sí' }],
    },
    alwaysRun: {
      default: true,
      enum: [false, true],
      live: true,
      description: 'Run all the time; the run key then walks.',
      label: { en: 'Always run', es: 'Correr siempre' },
      group: 'controls',
      valueLabels: [{ en: 'No', es: 'No' }, { en: 'Yes', es: 'Sí' }],
    },
    jsUrl: { live: false, description: 'Emscripten glue URL. Defaults to ./qwasm2.js.' },
    wasmUrl: { live: false, description: 'WASM URL. Defaults to ./qwasm2.wasm.' },
  },
  options: {
    load: { live: false, description: 'Start from this saved game (slot: save0 is the autosave; save1…, quick).' },
    map: { live: false, description: 'Start in this level (base1, jail1…).' },
    skill: { enum: [0, 1, 2, 3], live: false, description: 'Difficulty of a new game: 0 easy … 3 nightmare.' },
  },
  assets: {
    pak0: { allowedTypes: ['.pak'], live: false, description: "Quake II's pak0.pak, of the demo or the full game. Required to start." },
    pak1: { allowedTypes: ['.pak'], live: false, description: 'pak1.pak, of the 3.20 update.' },
    pak2: { allowedTypes: ['.pak'], live: false, description: 'pak2.pak, of the 3.20 update.' },
  },
  storage: {
    namespace: {
      default: 'default',
      live: false,
      description: "Folder for this game's saves, inside the engine's own qwasm2/ folder (OPFS qwasm2/<namespace>/).",
    },
    persist: { enum: ['opfs', null], live: false, description: 'null keeps nothing; otherwise saves and config.cfg are mirrored to OPFS.' },
  },
};
