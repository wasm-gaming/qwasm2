// What needs no browser: the settings, the bindings, the size of the picture, saved games' heads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { QWASM2_CONTROLS, QWASM2_SPEC, bindCommands, bindings, packSave, parseSave, pictureSize, quakeKey, settingsCvars, unpackSave } from '../dist/qwasm2/qwasm2.sdk.js';
import { settingsModel } from '../dist/qwasm2/engine-specs.js';

test('every setting has a name in both languages, and its default among its values', () => {
  const settings = Object.entries(QWASM2_SPEC.config).filter(([, p]) => p.label);
  assert.deepEqual(settings.map(([id]) => id), ['renderer', 'aspect', 'resolution', 'renderFilter', 'gamma', 'volume', 'sensitivity', 'invertLook', 'alwaysRun']);
  for (const [id, property] of settings) {
    assert.ok(property.label.en && property.label.es, id);
    assert.ok(property.enum.includes(property.default), id);
    assert.equal(property.live, id !== 'renderer', id);
    if (property.valueLabels) assert.equal(property.valueLabels.length, property.enum.length, id);
  }
  assert.ok(settingsModel(QWASM2_SPEC.config).length >= 3);
});

test('each control has its own key and button, none of them Ctrl or Alt', () => {
  const keys = QWASM2_CONTROLS.map((c) => quakeKey(c.code));
  assert.ok(keys.every(Boolean));
  assert.equal(new Set(keys).size, keys.length);
  const buttons = QWASM2_CONTROLS.map((c) => c.button).filter((b) => b !== undefined);
  assert.equal(new Set(buttons).size, buttons.length);
  assert.ok(!buttons.includes(9), 'Start is the menu');
  assert.ok(!keys.includes('CTRL') && !keys.includes('ALT'));
  assert.equal(bindings().size, keys.length + buttons.length);
});

test('keys', () => {
  assert.equal(quakeKey('KeyW'), 'w');
  assert.equal(quakeKey('Digit7'), '7');
  assert.equal(quakeKey('F6'), 'F6');
  assert.equal(quakeKey('Semicolon'), 'SEMICOLON');
  for (const code of ['Escape', 'Backquote', 'F13', 'constructor', '']) assert.equal(quakeKey(code), undefined, code);
});

test('rebinding frees the keys left behind', () => {
  const lines = bindCommands(bindings({ keys: { forward: 'ArrowUp' }, buttons: { jump: 11 } }));
  assert.ok(lines.includes('unbind "w"'));
  assert.ok(lines.includes('bind "UPARROW" "+forward"'));
  assert.ok(lines.includes('unbind "BTN_SOUTH"'));
  assert.ok(lines.includes('bind "STICK_RIGHT" "+moveup"'));
  assert.ok(!lines.includes('unbind "s"'));
});

test('the picture fits its box, and Quake', () => {
  const size = (w, h, dpr, aspect, resolution, renderer) => Object.values(pictureSize({ width: w, height: h }, dpr, aspect, resolution, renderer));
  assert.deepEqual(size(1280, 720, 1, 'window', 'auto'), [1280, 720, 1280, 720]);
  assert.deepEqual(size(1920, 1080, 2, 'window', 'auto'), [1920, 1080, 2560, 1440]);
  assert.deepEqual(size(1920, 1080, 2, 'window', 'auto', 'soft'), [1920, 1080, 1280, 720], 'the processor draws less');
  assert.deepEqual(size(1920, 1080, 1, 'window', 'native'), [1920, 1080, 1920, 1080]);
  assert.deepEqual(size(1920, 1080, 1, '4:3', 480), [1440, 1080, 640, 480]);
  assert.deepEqual(size(800, 800, 1, '16:9', 'auto'), [800, 450, 800, 450]);
  assert.deepEqual(size(400, 800, 2, 'window', 'auto'), [400, 320, 800, 640], 'held upright: 5:4, with bars');
  for (const box of [[3840, 2160], [5120, 1440], [100, 100], [0, 0], [2560, 1080], [3000, 100]]) {
    for (const aspect of QWASM2_SPEC.config.aspect.enum) {
      for (const resolution of QWASM2_SPEC.config.resolution.enum) {
        const p = pictureSize({ width: box[0], height: box[1] }, 2, aspect, resolution);
        const told = `${box} ${aspect} ${resolution}: ${JSON.stringify(p)}`;
        assert.ok(p.width >= 320 && p.width <= 4096 && p.width % 8 === 0, told);
        assert.ok(p.height >= 200 && p.height <= 4096, told);
        if (box[0] > 320 && box[1] >= 200) assert.ok(Math.abs(p.width / p.height / (p.cssWidth / p.cssHeight) - 1) < 0.03, told);
      }
    }
  }
});

test('settings are console variables', () => {
  const settings = { gamma: 1.6, volume: 0.5, sensitivity: 4, invertLook: true, alwaysRun: true };
  assert.equal(settingsCvars(settings).m_pitch, '-0.022');
  assert.equal(settingsCvars(settings).joy_pitchspeed, '-120');
  assert.equal(settingsCvars({ ...settings, invertLook: false }, -80).joy_pitchspeed, '80', "the player's own speed is kept");
  assert.equal(settingsCvars(settings).cl_run, '1');
});

/** A `server.ssv`: comment, command, variables. */
const server = (comment, command, variables = {}) => {
  const bytes = new Uint8Array(160 + 256 * Object.keys(variables).length);
  const put = (at, text) => new TextEncoder().encodeInto(text, bytes.subarray(at));
  put(0, comment);
  put(32, command);
  Object.entries(variables).forEach(([name, value], i) => { put(160 + 256 * i, name); put(288 + 256 * i, value); });
  return bytes;
};

test('the head of a saved game', () => {
  const at = new Date(5);
  const read = (...args) => { const s = parseSave('save1', server(...args), at); return s && [s.title, s.map, s.skill, s.autosave]; };
  assert.deepEqual(read(' 9:05 12/25  Outer Base', 'base1', { coop: '0', skill: '2' }), ['Outer Base', 'base1', 2, false]);
  assert.deepEqual(read('ENTERING Installation', 'base2$base1a', { skill: '0' }), ['Installation', 'base2', 0, true]);
  assert.deepEqual(read('ENTERING ', '*eou1_.cin+*bunk1$start'), ['bunk1', 'bunk1', 1, true]);
  assert.equal(read('nonsense', 'base1'), null);
  assert.equal(parseSave('save1', new Uint8Array(20)), null);
});

test('a saved game is one tar file, its head first', () => {
  const savedAt = new Date(1_700_000_000_000);
  const files = [['base1.sav', 700], ['game.ssv', 512], ['server.ssv', 300], ['base1.sv2', 0]].map(([name, size]) => ({ name, bytes: new Uint8Array(size).fill(size % 251) }));
  const tar = packSave('save1', files, savedAt);
  const back = unpackSave(tar);
  assert.equal(back.files[0].name, 'server.ssv');
  const byName = (list) => Object.fromEntries(list.map((f) => [f.name, f.bytes]));
  assert.deepEqual(byName(back.files), byName(files));
  assert.deepEqual(back.savedAt, savedAt);
  assert.deepEqual(unpackSave(tar.subarray(0, 1100)).files.map((f) => f.name), ['server.ssv'], 'from its beginning alone');
  assert.deepEqual(unpackSave(new TextEncoder().encode('nonsense'.repeat(200))).files, []);
  const listed = spawnSync('tar', ['-tf', '-'], { input: tar });
  assert.equal(listed.stderr.toString(), '');
  assert.deepEqual(listed.stdout.toString().trim().split('\n'), ['save1/server.ssv', 'save1/base1.sav', 'save1/base1.sv2', 'save1/game.ssv']);
});
