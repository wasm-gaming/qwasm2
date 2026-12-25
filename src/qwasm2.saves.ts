/**
 * Saved games: what they say of themselves, and how they are kept.
 *
 * To Quake II a saved game is a directory: `server.ssv`, `game.ssv`, and two files for each
 * level visited. In OPFS each is one file, `qwasm2/<namespace>/<slot>.tar`, which the browser
 * replaces whole or not at all: a page closed halfway never leaves half a saved game. Next to
 * it goes its picture, `<slot>.jpg`.
 */
export const ENGINE_ID = 'qwasm2';
export const DEFAULT_STORAGE_NAMESPACE = 'default';
export const CONFIG_FILE = 'config.cfg';
/** Written by the engine as the player enters each level. */
export const AUTOSAVE = 'save0';

/** A saved game, as its files describe it. */
export interface Qwasm2Save {
  /** `save0` is the autosave, `save1`… are Quake II's own menu's; `quick` is F6's. */
  slot: string;
  /** The level's name, as the game shows it; the engine cuts long ones. */
  title: string;
  map: string;
  skill: number;
  /** Written by the engine on entering a level. */
  autosave: boolean;
  savedAt: Date;
  /** The game as it was saved, a JPEG. */
  thumbnail: Blob | null;
}

export type Bytes = Uint8Array<ArrayBuffer>;

/** One file of a saved game. */
export interface SaveFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * Where an engine keeps one namespace: `<engineId>/<namespace>`, relative to the OPFS
 * root. Identical in every wasm-gaming engine: segments cleaned, `.` and `..` dropped, anything outside
 * `[A-Za-z0-9._-]` → `_`, nothing usable → `default`; a leading `<engineId>/` is
 * stripped once.
 */
export function storagePath(
  engineId: string,
  namespace: unknown,
): { namespace: string; path: string; prefixed: boolean } {
  const segments =
    typeof namespace === 'string'
      ? namespace
          .split('/')
          .map((segment) => segment.trim())
          .filter((segment) => segment && segment !== '.' && segment !== '..')
          .map((segment) => segment.replace(/[^A-Za-z0-9._-]/g, '_'))
      : [];
  const prefixed = segments.length > 1 && segments[0] === engineId;
  if (prefixed) segments.shift();
  const cleaned = segments.join('/') || DEFAULT_STORAGE_NAMESPACE;
  return { namespace: cleaned, path: `${engineId}/${cleaned}`, prefixed };
}

export async function opfsDir(path: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    let dir = await navigator.storage.getDirectory();
    for (const segment of path.split('/').filter(Boolean)) {
      dir = await dir.getDirectoryHandle(segment, { create });
    }
    return dir;
  } catch {
    return null;
  }
}

export function checkName(kind: string, name: string): string {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) throw new Error(`qwasm2: "${name}" is not a ${kind}`);
  return name;
}

// ---- Tar (ustar): 512-byte blocks, a header before each file ----

const BLOCK = 512;
const blocks = (length: number): number => Math.ceil(length / BLOCK) * BLOCK;
const latin1 = (bytes: Uint8Array): string => Array.from(bytes, (c) => String.fromCharCode(c)).join('');
const cString = (bytes: Uint8Array): string => latin1(bytes).split('\0', 1)[0]!;

/** `server.ssv` goes first: its beginning is all that a list of saved games needs. */
export function packSave(slot: string, files: readonly SaveFile[], savedAt: Date): Bytes {
  const ordered = [...files].sort((a, b) => Number(b.name === 'server.ssv') - Number(a.name === 'server.ssv') || (a.name < b.name ? -1 : 1));
  const tar = new Uint8Array(ordered.reduce((sum, { bytes }) => sum + BLOCK + blocks(bytes.length), 2 * BLOCK));
  let at = 0;
  for (const { name, bytes } of ordered) {
    const put = (offset: number, text: string): void => {
      for (let i = 0; i < text.length; i++) tar[at + offset + i] = text.charCodeAt(i);
    };
    const octal = (value: number, digits: number): string => value.toString(8).padStart(digits, '0');
    put(0, `${slot}/${name}`);
    put(100, '0000644\x000000000\x000000000\0');
    put(124, `${octal(bytes.length, 11)}\0${octal(Math.floor(savedAt.getTime() / 1000), 11)}\0`);
    put(148, '        0'); // the checksum counts as spaces; then the type: a file
    put(257, 'ustar\x0000');
    const sum = tar.subarray(at, at + BLOCK).reduce((a, b) => a + b, 0);
    put(148, `${octal(sum, 6)}\0 `);
    tar.set(bytes, at + BLOCK);
    at += BLOCK + blocks(bytes.length);
  }
  return tar;
}

/** The files of a saved game that are whole in these bytes, which may be only its beginning. */
export function unpackSave(tar: Uint8Array): { files: SaveFile[]; savedAt: Date } {
  const files: SaveFile[] = [];
  let savedAt = new Date(0);
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const field = (from: number, length: number): string => cString(tar.subarray(at + from, at + from + length));
    const size = parseInt(field(124, 12), 8);
    if (field(257, 5) !== 'ustar' || !(size >= 0) || at + BLOCK + size > tar.length) break;
    const name = field(0, 100).split('/').pop()!;
    if (/^[A-Za-z0-9_-]+\.(ssv|sav|sv2)$/.test(name)) {
      files.push({ name, bytes: tar.slice(at + BLOCK, at + BLOCK + size) });
      savedAt = new Date(parseInt(field(136, 12), 8) * 1000);
    }
    at += BLOCK + blocks(size);
  }
  return { files, savedAt };
}

// ---- What a saved game says of itself ----

const COMMENT_SIZE = 32;
const TEXT_SIZE = 128;
/** `12:34 12/25  `, before the level's name */
const DATE_SIZE = 13;

/** What a `server.ssv` says of its game, or `null` if it is not one. */
export function parseSave(slot: string, bytes: Uint8Array, savedAt = new Date(), thumbnail: Blob | null = null): Qwasm2Save | null {
  // a comment, the command that started the level, and variables: pairs of name and value
  if (bytes.length < COMMENT_SIZE + TEXT_SIZE) return null;
  const comment = cString(bytes.subarray(0, COMMENT_SIZE));
  const command = cString(bytes.subarray(COMMENT_SIZE, COMMENT_SIZE + TEXT_SIZE));
  const autosave = comment.startsWith('ENTERING ');
  if (!autosave && !/^[ \d]\d:\d\d [ \d]\d\/[ \d]\d {2}/.test(comment)) return null;
  // "*film.cin+*level$place": the level is last, the star ends a unit
  const map = command.split('+').pop()!.replace(/^\*/, '').split('$', 1)[0]!;
  if (!map) return null;
  let skill = 1;
  for (let at = COMMENT_SIZE + TEXT_SIZE; at + 2 * TEXT_SIZE <= bytes.length; at += 2 * TEXT_SIZE) {
    if (cString(bytes.subarray(at, at + TEXT_SIZE)) === 'skill') skill = Number(cString(bytes.subarray(at + TEXT_SIZE, at + 2 * TEXT_SIZE)));
  }
  const title = comment.slice(autosave ? 'ENTERING '.length : DATE_SIZE).trim();
  return { slot, title: title || map, map, skill, autosave, savedAt, thumbnail };
}

/** The autosave first, then by slot. */
export const bySlot = (a: Qwasm2Save, b: Qwasm2Save): number => a.slot.localeCompare(b.slot, 'en', { numeric: true });

// ---- OPFS ----

export const toPicture = (bytes: Bytes | undefined): Blob | null => (bytes ? new Blob([bytes], { type: 'image/jpeg' }) : null);

/** The files of a namespace; of the saved games, no more than their first `limit` bytes. */
export async function readFiles(dir: FileSystemDirectoryHandle, limit = Infinity): Promise<Map<string, Bytes>> {
  const files = new Map<string, Bytes>();
  // `entries()` is in every browser with OPFS, not in TypeScript's DOM library
  const entries = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
  for await (const [name, handle] of entries) {
    if (handle.kind !== 'file' || !(name === CONFIG_FILE || /\.(tar|jpg)$/.test(name))) continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    const part = name.endsWith('.tar') && file.size > limit ? file.slice(0, limit) : file;
    if (file.size) files.set(name, new Uint8Array(await part.arrayBuffer()));
  }
  return files;
}

export async function writeFile(dir: FileSystemDirectoryHandle, name: string, bytes: Bytes): Promise<void> {
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await writable.write(bytes);
  await writable.close();
}

/** Far more than any `server.ssv`. */
const HEAD_SIZE = 64 * 1024;

/** The saved games of a namespace, without starting the engine. */
export async function readSaves(namespace?: string): Promise<Qwasm2Save[]> {
  const dir = await opfsDir(storagePath(ENGINE_ID, namespace).path, false);
  if (!dir) return [];
  const stored = await readFiles(dir, HEAD_SIZE);
  const saves: Qwasm2Save[] = [];
  for (const [name, bytes] of stored) {
    if (!name.endsWith('.tar')) continue;
    const slot = name.slice(0, -4);
    const { files, savedAt } = unpackSave(bytes);
    const head = files.find((file) => file.name === 'server.ssv');
    const save = head && parseSave(slot, head.bytes, savedAt, toPicture(stored.get(`${slot}.jpg`)));
    if (save) saves.push(save);
  }
  return saves.sort(bySlot);
}

/** Deletes a saved game of a namespace. For a running engine, use `play.deleteSave`. */
export async function removeSave(namespace: string | undefined, slot: string): Promise<void> {
  checkName('slot', slot);
  const dir = await opfsDir(storagePath(ENGINE_ID, namespace).path, false);
  for (const name of [`${slot}.tar`, `${slot}.jpg`]) await dir?.removeEntry(name).catch(() => {});
}
