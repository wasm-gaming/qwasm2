/**
 * The controls, as Quake II key bindings.
 *
 * A physical key (`KeyboardEvent.code`) is the Quake key a US keyboard has in that place,
 * which is how the engine reads keys in game (`patches/0003`). The sticks of a gamepad are not
 * bindings: left moves, right looks.
 */

/** A control a player can rebind, with its defaults. */
export interface Qwasm2ControlSpec {
  id: string;
  label: { en: string; es: string };
  /** The Quake II command it runs. */
  command: string;
  code: string;
  /** Of the standard mapping. None: the sticks do it, and a player can add one. */
  button?: number;
}

// Ctrl and Alt are no one's default: Ctrl+W closes the tab, and a page cannot prevent it.
export const QWASM2_CONTROLS: readonly Qwasm2ControlSpec[] = Object.freeze([
  { id: 'attack', label: { en: 'Fire', es: 'Disparar' }, command: '+attack', code: 'Enter', button: 7 },
  { id: 'jump', label: { en: 'Jump / swim up', es: 'Saltar / subir nadando' }, command: '+moveup', code: 'Space', button: 0 },
  { id: 'crouch', label: { en: 'Crouch / swim down', es: 'Agacharse / bajar nadando' }, command: '+movedown', code: 'KeyC', button: 1 },
  { id: 'forward', label: { en: 'Forward', es: 'Avanzar' }, command: '+forward', code: 'KeyW' },
  { id: 'back', label: { en: 'Back', es: 'Retroceder' }, command: '+back', code: 'KeyS' },
  { id: 'left', label: { en: 'Step left', es: 'Paso a la izquierda' }, command: '+moveleft', code: 'KeyA' },
  { id: 'right', label: { en: 'Step right', es: 'Paso a la derecha' }, command: '+moveright', code: 'KeyD' },
  { id: 'run', label: { en: 'Run / walk', es: 'Correr / andar' }, command: '+speed', code: 'ShiftLeft', button: 10 },
  { id: 'nextWeapon', label: { en: 'Next weapon', es: 'Arma siguiente' }, command: 'weapnext', code: 'KeyE', button: 5 },
  { id: 'previousWeapon', label: { en: 'Previous weapon', es: 'Arma anterior' }, command: 'weapprev', code: 'KeyQ', button: 4 },
  { id: 'inventory', label: { en: 'Inventory', es: 'Inventario' }, command: 'inven', code: 'Tab', button: 3 },
  { id: 'useItem', label: { en: 'Use item', es: 'Usar objeto' }, command: 'invuse', code: 'KeyF', button: 2 },
  { id: 'nextItem', label: { en: 'Next item', es: 'Objeto siguiente' }, command: 'invnext', code: 'KeyX', button: 15 },
  { id: 'previousItem', label: { en: 'Previous item', es: 'Objeto anterior' }, command: 'invprev', code: 'KeyZ', button: 14 },
  { id: 'objectives', label: { en: 'Objectives', es: 'Objetivos' }, command: 'cmd help', code: 'F1', button: 12 },
]);

/** The player's bindings, by control id. What is left out keeps its default. */
export interface Qwasm2Controls {
  keys?: Record<string, string>;
  buttons?: Record<string, number>;
}

const NAMED: Readonly<Record<string, string>> = {
  Tab: 'TAB', Enter: 'ENTER', NumpadEnter: 'KP_ENTER', Space: 'SPACE', Backspace: 'BACKSPACE',
  ArrowUp: 'UPARROW', ArrowDown: 'DOWNARROW', ArrowLeft: 'LEFTARROW', ArrowRight: 'RIGHTARROW',
  AltLeft: 'ALT', AltRight: 'ALT', ControlLeft: 'CTRL', ControlRight: 'CTRL', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT',
  Insert: 'INS', Delete: 'DEL', PageDown: 'PGDN', PageUp: 'PGUP', Home: 'HOME', End: 'END', Pause: 'PAUSE',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: 'SEMICOLON', Quote: 'QUOTE', Comma: ',', Period: '.', Slash: '/',
};

/**
 * Quake II's name for a physical key; `undefined` for one it does not have, and for Escape
 * and the key left of 1, which open its menu and its console.
 */
export function quakeKey(code: string): string | undefined {
  const plain = /^(?:Key([A-Z])|Digit(\d)|(F(?:[1-9]|1[0-2])))$/.exec(code);
  if (plain) return plain[1]?.toLowerCase() ?? plain[2] ?? plain[3];
  return Object.hasOwn(NAMED, code) ? NAMED[code] : undefined;
}

/** Quake II's names for the buttons of the standard mapping. Start (9) opens its menu. */
const BUTTONS: readonly (string | undefined)[] = [
  'BTN_SOUTH', 'BTN_EAST', 'BTN_WEST', 'BTN_NORTH', 'SHOULDR_LEFT', 'SHOULDR_RIGHT', 'TRIG_LEFT', 'TRIG_RIGHT',
  'BTN_BACK', undefined, 'STICK_LEFT', 'STICK_RIGHT', 'DP_UP', 'DP_DOWN', 'DP_LEFT', 'DP_RIGHT', 'BTN_GUIDE',
];

const buttonKey = (button: number | undefined): string | undefined => (button === undefined ? undefined : BUTTONS[button]);

/** The Quake key → command table for some bindings. Defaults that lost their key are not in it. */
export function bindings(controls: Qwasm2Controls = {}): Map<string, string> {
  const table = new Map<string, string>();
  for (const { id, command, code, button } of QWASM2_CONTROLS) {
    const key = quakeKey(controls.keys?.[id] ?? code);
    const pad = buttonKey(controls.buttons?.[id] ?? button);
    if (key) table.set(key, command);
    if (pad) table.set(pad, command);
  }
  return table;
}

/** Console lines that change `previous` (default: the defaults) into `next`. */
export function bindCommands(next: ReadonlyMap<string, string>, previous: ReadonlyMap<string, string> = bindings()): string[] {
  const quote = (key: string): string => `"${key}"`;
  return [
    ...[...previous.keys()].filter((key) => !next.has(key)).map((key) => `unbind ${quote(key)}`),
    ...[...next].map(([key, command]) => `bind ${quote(key)} "${command}"`),
  ];
}
