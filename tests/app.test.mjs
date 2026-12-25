// The app on the built engine, in Chromium, driven as a player does. Data: browser.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dataFile, serve, shot } from './browser.mjs';

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000">
<div id="app" style="position:fixed;inset:0"></div>
<script type="module">
import { mount } from '/app/app.js';
import { createInput } from '/engine-specs.js';
import { Qwasm2Play } from '/qwasm2.sdk.js';
const pak = (name) => async () => { const r = await fetch('/data/' + name); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; };
window.pad = { index: 0, connected: true, mapping: 'standard', id: 'test', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
if (!location.hash.includes('nopad')) navigator.getGamepads = () => [window.pad];
// The app keeps its engine to itself: the tests hold it as it starts.
const { resume } = Qwasm2Play.prototype;
Qwasm2Play.prototype.resume = function (...args) { window.play = this; return resume.apply(this, args); };
window.exits = 0;
window.handle = await mount(document.getElementById('app'), {
  game: { slug: 'quake2', title: 'Quake II' }, storage: { namespace: 'quake2' }, input: createInput(),
  assets: { pak0: pak('pak0.pak'), pak1: pak('pak1.pak'), pak2: pak('pak2.pak') }, exit: () => exits++,
  locale: location.hash.includes('es') ? 'es' : 'en' });
window.ready = true;
</script>`;

/** A PAK with one file, of one byte. */
const SMALL_PAK = Buffer.alloc(77);
SMALL_PAK.write('PACK');
SMALL_PAK.writeInt32LE(13, 4);
SMALL_PAK.writeInt32LE(64, 8);
SMALL_PAK.write('nothing.txt', 13);
SMALL_PAK.writeInt32LE(12, 13 + 56);
SMALL_PAK.writeInt32LE(1, 13 + 60);

/** The data's pak0 in a zip behind some other bytes, as in id Software's self-extracting demo. */
function demoZip() {
  const dir = mkdtempSync(join(tmpdir(), 'qwasm2-'));
  const inside = join(dir, 'Install/Data/baseq2');
  mkdirSync(inside, { recursive: true });
  copyFileSync(dataFile('pak0.pak'), join(inside, 'pak0.pak'));
  execFileSync('zip', ['-q1r', 'demo.zip', 'Install'], { cwd: dir });
  const exe = join(dir, 'demo.exe');
  writeFileSync(exe, Buffer.alloc(1000, 'MZ'));
  appendFileSync(exe, readFileSync(join(dir, 'demo.zip')));
  return exe;
}

let site;
before(async () => { site = await serve(PAGE); });
after(() => site?.close());

async function profile(viewport = { width: 960, height: 540 }) {
  const context = await site.browser.newContext({ viewport });
  context.open = async (hash = '') => {
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    page.log = [];
    page.on('console', (m) => page.log.push(m.text()));
    page.on('crash', () => page.errors.push('the page crashed'));
    await page.goto(`${site.url}#${hash}`);
    await page.waitForFunction('window.ready');
    return page;
  };
  return context;
}

const on = (page, name) =>
  page.waitForFunction((n) => document.querySelector('.q2-app')?.dataset.screen === n, name, { timeout: 15_000 }).catch((error) => explain(page, error, name));
/** What the page was doing when it did not get there. */
const explain = async (page, error, what) => {
  await shot(page, 'app-failed');
  const state = await page.evaluate(() => JSON.stringify([
    document.querySelector('.q2-app')?.dataset.screen, window.play?.status, window.play?.pausedBy, window.play?.pointerCaptured, document.querySelector('.q2-overlay')?.innerText]));
  throw new Error(`waiting for ${what}: ${error.message}\n${state}\n${(page.log ?? []).slice(-12).join('\n')}`);
};
const focused = (page) => page.evaluate(() => document.querySelector('.q2-overlay .is-focused')?.dataset.id ?? null);
const inGame = async (page) => {
  await on(page, 'game');
  // a new game starts with a film: firing skips it
  await page.evaluate(() => { window.skipping ??= setInterval(() => {
    if (!window.play?.status.cinematic || play.pausedBy) return;
    play.press('attack', true);
    setTimeout(() => play.press('attack', false), 100);
  }, 400); });
  await page.waitForFunction('window.play?.status.inGame', null, { timeout: 25_000 }).catch((error) => explain(page, error, 'the game'));
  await page.waitForTimeout(300);
};
const key = async (page, ...keys) => {
  for (const k of keys) {
    await page.keyboard.press(k, { delay: 40 });
    await page.waitForTimeout(120);
  }
};
/** One press of the pad. It lasts one frame, not a time: a direction held by a slow machine repeats. */
const press = async (page, ...buttons) => {
  await page.evaluate(async (indexes) => {
    const set = (pressed) => indexes.forEach((i) => { pad.buttons[i] = { pressed, value: +pressed }; });
    // after everything that reads the pad in that frame
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    set(true);
    await frame();
    set(false);
    await frame();
  }, buttons);
  await page.waitForTimeout(150);
};
const A = 0, B = 1, Y = 3, SELECT = 8, START = 9, UP = 12, DOWN = 13, RIGHT = 15;

describe('app', { concurrency: 3 }, () => {
  test('a first game, saved, left, and gone on with in the next visit: by gamepad', async () => {
    const context = await profile();
    let page = await context.open();
    await on(page, 'start');
    assert.equal(await page.locator('[data-id=continue]').count(), 0);
    assert.equal(await focused(page), 'new');
    await shot(page, 'app-first');
    await press(page, A);
    await on(page, 'skill');
    assert.equal(await focused(page), 'skill1', 'Normal');
    await press(page, DOWN);
    await press(page, A);
    await inGame(page);

    await press(page, SELECT, START);
    await on(page, 'pause');
    assert.equal(await focused(page), 'continue');
    assert.equal(await page.evaluate(() => play.pausedBy), 'app');
    await shot(page, 'app-pause');
    await press(page, DOWN);
    await press(page, A);
    await on(page, 'saves');
    assert.equal(await focused(page), 'save1');
    await press(page, RIGHT);
    assert.equal(await focused(page), 'save2');
    await press(page, A);
    await on(page, 'pause');
    assert.deepEqual(await page.evaluate(() => play.listSaves().map((s) => [s.slot, s.skill])), [['save0', 2], ['save2', 2]]);

    await press(page, UP);
    await press(page, UP);
    assert.equal(await focused(page), 'exit', 'the list goes round');
    await press(page, A);
    await page.waitForFunction('exits === 1');
    assert.deepEqual(page.errors, []);
    await page.close();

    page = await context.open();
    await on(page, 'start');
    assert.equal(await focused(page), 'continue');
    await shot(page, 'app-start');
    await press(page, DOWN);
    await press(page, DOWN);
    await press(page, A);
    await on(page, 'saves');
    assert.equal(await focused(page), 'auto', 'the last one');
    assert.equal(await page.locator('.save img').count(), 3, 'all with their picture');
    await shot(page, 'app-saves');

    // Y deletes, asking first, with No focused
    await press(page, RIGHT);
    await press(page, RIGHT);
    await press(page, RIGHT);
    assert.equal(await focused(page), 'save2');
    await press(page, Y);
    await on(page, 'confirm');
    assert.equal(await focused(page), 'no');
    await shot(page, 'app-confirm');
    await press(page, A);
    await on(page, 'saves');
    assert.equal(await page.locator('.save img').count(), 3);
    await press(page, Y);
    await press(page, DOWN);
    await press(page, A);
    await on(page, 'saves');
    assert.equal(await page.locator('.save img').count(), 2);
    await press(page, B);
    await on(page, 'start');
    await press(page, UP);
    await press(page, UP);
    await press(page, A);
    await inGame(page);
    assert.equal(await page.evaluate(() => play.listSaves()[0].skill), 2);
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('keyboard and mouse: Escape, losing the mouse, Quake II’s own menu', async () => {
    const context = await profile();
    const page = await context.open('nopad');
    await on(page, 'start');
    await key(page, 's');
    assert.equal(await focused(page), 'settings', 'S moves down');
    await key(page, 'w');
    await page.locator('[data-id=new]').click();
    await page.locator('[data-id=skill0]').click();
    await inGame(page);
    await page.mouse.click(480, 200);
    await page.waitForFunction('play.pointerCaptured');
    await page.evaluate(() => document.exitPointerLock()); // what the browser does with Escape
    await on(page, 'pause');
    assert.equal(await page.evaluate(() => play.pausedBy), 'app');
    await page.waitForTimeout(400);
    await key(page, 'Escape');
    await on(page, 'game');
    assert.equal(await page.evaluate(() => play.pausedBy), null);

    await page.waitForTimeout(300);
    await key(page, 'F2'); // Quake II's own saved games, inside the picture
    await key(page, 'Escape');
    await on(page, 'pause');
    await key(page, 'Enter');
    await on(page, 'game');
    await page.waitForTimeout(300);
    await shot(page, 'app-after-menu');

    // a new game over the one being played asks first
    await key(page, 'Escape');
    await on(page, 'pause');
    await page.locator('[data-id=new]').click();
    await page.locator('[data-id=skill3]').click();
    await on(page, 'confirm');
    await page.locator('[data-id=yes]').click();
    await page.waitForTimeout(600);
    await inGame(page);
    assert.equal(await page.evaluate(async () => (await play.save('save1')).skill), 3);

    // hiding the page keeps the place
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => play.listSaves().some((s) => s.slot === 'auto' && s.thumbnail));
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('settings and controls, before the engine and after, in Spanish', async () => {
    const context = await profile();
    let page = await context.open('es,nopad');
    await on(page, 'start');
    assert.match(await page.locator('.q2-overlay').innerText(), /Nueva partida/);
    await page.locator('[data-id=settings]').click();
    await on(page, 'settings');
    const text = await page.locator('.q2-settings').innerText();
    for (const word of ['Gráficos', 'Resolución', 'Brillo', 'Volumen', 'Sensibilidad del ratón', 'Disparar']) assert.ok(text.includes(word), word);
    await shot(page, 'app-settings');
    await key(page, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight'); // the fifth: brightness
    await key(page, 'Escape');
    await on(page, 'start');
    await page.locator('[data-id=new]').click();
    await page.locator('[data-id=skill1]').click();
    await inGame(page);
    const gamma = () => page.evaluate(async () => (await play.config()).gamma.value);
    const first = await gamma();
    assert.notEqual(first, 1.6, 'the engine starts with it');
    await key(page, 'Escape');
    await on(page, 'pause');
    await page.locator('[data-id=settings]').click();
    await on(page, 'settings');
    await key(page, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight');
    assert.notEqual(await gamma(), first, 'and changes while playing');
    const last = await gamma();
    await key(page, 'Escape');
    await on(page, 'pause');
    assert.deepEqual(page.errors, []);
    await page.close();

    page = await context.open('es,nopad');
    assert.equal(await page.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('settings');
      return JSON.parse(await (await (await dir.getFileHandle('qwasm2.json')).getFile()).text()).values.gamma;
    }), last);
    await context.close();
  });

  test('the demo: files chosen once', async () => {
    const context = await profile({ width: 1280, height: 720 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${site.url}index.html`);
    await page.locator('#ask').waitFor();
    await shot(page, 'demo');
    const status = (text) => page.locator('#status', { hasText: text }).waitFor({ timeout: 25_000 });
    await page.locator('#files').setInputFiles({ name: 'notes.pak', mimeType: '', buffer: Buffer.from('PACK') });
    await status('notes.pak is not');
    await page.locator('#files').setInputFiles({ name: 'other.zip', mimeType: '', buffer: Buffer.from('nonsense') });
    await status('other.zip is not');
    const extra = { name: 'PAK1.PAK', mimeType: '', buffer: SMALL_PAK };
    await page.locator('#files').setInputFiles([extra]);
    await status('pak0.pak is missing');
    // another pak0 on its own replaces what there was: here, out of a program with a zip in it
    await page.locator('#files').setInputFiles(demoZip());
    await status(/^Ready: pak0\.pak$/);
    await page.locator('#files').setInputFiles([extra]);
    await status('Ready: pak0.pak, pak1.pak');
    await page.locator('#play').click();
    await on(page, 'start');
    await page.reload();
    await on(page, 'start');
    await page.locator('[data-id=new]').click();
    await page.locator('[data-id=skill1]').click();
    await on(page, 'game');
    await page.waitForTimeout(1500);
    await shot(page, 'demo-game');
    assert.deepEqual(errors, []);
    await context.close();
  });
});
