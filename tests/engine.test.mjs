// The built engine (dist/qwasm2/) in Chromium, without the SDK. Data: browser.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { maps, serve, shot } from './browser.mjs';

const IN_GAME = 1, IN_MENU = 2, CONSOLE = 4;
// What only the way a renderer draws can change runs with both; the rest with the faster one here
const RENDERERS = ['gles3', 'soft'];

const PAGE = `<!doctype html><body style="margin:0;background:#000">
<canvas id="canvas" style="width:640px;height:360px;display:block"></canvas>
<script type="module">
import create from '/qwasm2.js';
window.hooks = { persist: 0, quit: 0, fatal: [] };
window.pad = { index: 0, connected: true, mapping: 'standard', id: 'test', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
navigator.getGamepads = () => [window.pad];
window.log = [];
window.start = async (args, config) => {
  const M = window.M = await create({ canvas: document.getElementById('canvas'),
    print: (t) => log.push(t), printErr: (t) => log.push(t),
    onPersist: () => hooks.persist++, onQuit: () => hooks.quit++, onFatal: (m) => hooks.fatal.push(m) });
  M.FS.mkdir('/baseq2'); M.FS.mkdir('/qwasm2'); M.FS.mkdir('/qwasm2/baseq2');
  for (const name of ['pak0.pak', 'pak1.pak', 'pak2.pak']) {
    const r = await fetch('/data/' + name);
    if (r.ok) M.FS.writeFile('/baseq2/' + name, new Uint8Array(await r.arrayBuffer()));
  }
  if (config) M.FS.writeFile('/qwasm2/baseq2/config.cfg', config);
  try { M.callMain(args); } catch (e) { if (e !== 'unwind') throw e; }
};
window.call = (name, ...args) => M.ccall(name, 'number', args.map(() => 'number'), args);
window.cmd = (text, now = 0) => M.ccall('web_command', 'number', ['string', 'number'], [text, now]);
window.cvar = (name) => M.ccall('web_get_cvar', 'string', ['string'], [name]);
window.setCvar = (name, value) => M.ccall('web_set_cvar', 'number', ['string', 'string'], [name, value]);
window.quakeStatus = () => call('web_status');
window.read = (path) => M.FS.readFile(path, { encoding: 'utf8' });
window.list = (path) => M.FS.readdir(path).filter((n) => !/^\\./.test(n)).sort();
window.ready = true;
</script>`;

let site, browser, base, first, second;

before(async () => {
  site = await serve(PAGE);
  ({ browser, url: base } = site);
  [first, second] = maps();
});
after(() => site?.close());

/** A page with the engine: in the first level, unless told otherwise. */
async function boot({ renderer = 'soft', args = ['+map', first], config, init } = {}) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('crash', () => page.errors.push('the page crashed'));
  if (init) await page.addInitScript(init);
  await page.goto(base);
  await page.waitForFunction('window.ready');
  await page.evaluate(([a, c]) => start(a, c), [['+set', 'vid_renderer', renderer, '+set', 'r_mode', '-1',
    '+set', 'r_customwidth', '640', '+set', 'r_customheight', '360', ...args], config]);
  if (args.includes('+map')) await until(page, `quakeStatus() & ${IN_GAME}`);
  await page.waitForTimeout(300);
  return page;
}

const until = (page, condition) => page.waitForFunction(condition, null, { timeout: 25_000 });
const size = (page) => page.evaluate(() => [M.canvas.width, M.canvas.height]);
const status = (page) => page.evaluate(() => quakeStatus());

/** Presses buttons of the gamepad for as many frames as it takes to be seen. */
async function press(page, ...buttons) {
  await page.evaluate(async (list) => {
    const frame = () => new Promise(requestAnimationFrame);
    const set = (v) => list.forEach((i) => { pad.buttons[i] = { pressed: v, value: +v }; });
    set(true); await frame(); await frame();
    set(false); await frame(); await frame(); await frame();
  }, buttons);
}

/** The player's position and view, as the engine prints them (viewpos). */
const player = (page) => page.evaluate(async () => {
  const seen = log.length;
  cmd('viewpos', 1);
  const line = log.slice(seen).join(' ').match(/position: (-?\d+) (-?\d+) (-?\d+), angles: (-?\d+) (-?\d+)/);
  const [x, y, z, pitch, yaw] = line.slice(1).map(Number);
  return { origin: [x, y, z], pitch, yaw };
});

/** Whether the canvas shows a picture, and not one colour. */
const colours = (page) => page.evaluate(() => {
  call('web_redraw');
  const copy = new OffscreenCanvas(64, 36).getContext('2d');
  copy.drawImage(M.canvas, 0, 0, 64, 36);
  const { data } = copy.getImageData(0, 0, 64, 36);
  return new Set(Array.from({ length: 64 * 36 }, (_, i) => data.slice(i * 4, i * 4 + 3).join())).size;
});

describe('engine', { concurrency: 2 }, () => {
  for (const renderer of RENDERERS) {
    test(`${renderer}: draws, and changes size while playing and while paused`, async () => {
      const page = await boot({ renderer });
      assert.equal(await page.evaluate(() => cvar('vid_renderer')), renderer);
      assert.deepEqual(await size(page), [640, 360]);
      assert.ok(await colours(page) > 50, 'there is a picture');
      await shot(page, `${renderer}-640x360`);
      for (const [ask, got] of [[[1280, 720], [1280, 720]], [[641, 480], [641, 480]], [[100, 100], [320, 200]]]) {
        await page.evaluate((a) => call('web_set_size', ...a), ask);
        await until(page, `M.canvas.width === ${got[0]} && M.canvas.height === ${got[1]} && quakeStatus() & ${IN_GAME}`);
        assert.ok(await colours(page) > 50, `there is a picture at ${got}`);
        await shot(page, `${renderer}-${got.join('x')}`);
      }
      await page.evaluate(() => { call('web_pause', 1); call('web_set_size', 800, 450); });
      assert.deepEqual(await size(page), [800, 450]);
      assert.ok(await colours(page) > 50, 'there is a picture while paused');
      assert.deepEqual(page.errors, []);
      await page.close();
    });
  }

  test('without WebGL 2, falls back to the software renderer', async () => {
    const page = await boot({ renderer: 'gles3', init: () => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type === 'webgl2' ? null : get.call(this, type, ...rest);
      };
    } });
    assert.equal(await page.evaluate(() => cvar('vid_renderer')), 'soft');
    assert.ok(await colours(page) > 50, 'there is a picture');
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('saves while paused, and loads it back from another level', async () => {
    const page = await boot();
    const before = await player(page);
    const saved = await page.evaluate(() => {
      call('web_pause', 1);
      const persisted = hooks.persist;
      const ok = cmd('save s0', 1);
      return { ok, called: hooks.persist - persisted, files: list('/qwasm2/baseq2/save/s0') };
    });
    assert.deepEqual(saved, { ok: 1, called: 1, files: [`${first}.sav`, `${first}.sv2`, 'game.ssv', 'server.ssv'].sort() });

    await page.evaluate(() => { call('web_pause', 0); pad.axes[1] = -1; });
    await page.waitForTimeout(800);
    await page.evaluate(() => { pad.axes[1] = 0; });
    assert.notDeepEqual((await player(page)).origin, before.origin, 'the left stick moves');

    const autosaved = await page.evaluate(() => hooks.persist);
    await page.evaluate((m) => cmd(`gamemap ${m}`), second);
    await until(page, `cvar('mapname') === '${second}' && quakeStatus() & ${IN_GAME}`);
    assert.equal(await page.evaluate(() => hooks.persist), autosaved + 1, 'the autosave is announced');
    await page.evaluate(() => cmd('load s0'));
    await until(page, `cvar('mapname') === '${first}' && quakeStatus() & ${IN_GAME}`);
    await page.waitForTimeout(300);
    const loaded = await player(page);
    loaded.origin.forEach((v, i) => assert.ok(Math.abs(v - before.origin[i]) < 8, `back at ${before.origin}: ${loaded.origin}`));
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('nothing runs while paused, and the time is not made up for', async () => {
    const page = await boot();
    await page.evaluate(() => { call('web_move', 0, 1); });
    await page.waitForTimeout(400);
    await page.evaluate(() => { call('web_pause', 1); call('web_move', 0, 0); });
    const stopped = await player(page);
    await page.waitForTimeout(1500);
    assert.deepEqual(await player(page), stopped);
    const seen = await page.evaluate(() => { call('web_pause', 0); return log.length; });
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate((n) => log.slice(n).filter((l) => /clamp/i.test(l)), seen), []);
    assert.ok(await status(page) & IN_GAME);
    await page.close();
  });

  test('the gamepad plays and works the menus; Select + Start is left to the page', async () => {
    const page = await boot({ config: 'bind BTN_SOUTH "set crosshair 3"\nbind TRIG_LEFT "set crosshair 2"\nset crosshair 0\n' });
    assert.equal(await page.evaluate(() => cvar('crosshair')), '0');
    await press(page, 0);
    assert.equal(await page.evaluate(() => cvar('crosshair')), '3', 'a button runs what it is bound to');
    await page.evaluate(async () => {
      pad.buttons[6] = { pressed: false, value: 0.3 };
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      pad.buttons[6] = { pressed: false, value: 0 };
    });
    assert.equal(await page.evaluate(() => cvar('crosshair')), '2', 'a trigger does not need to be pressed all the way');

    const before = await player(page);
    await page.evaluate(() => { pad.axes[2] = 1; });
    await page.waitForTimeout(400);
    await page.evaluate(() => { pad.axes[2] = 0; });
    assert.notEqual((await player(page)).yaw, before.yaw, 'the right stick turns');

    await press(page, 8, 9);
    assert.equal(await status(page) & IN_MENU, 0, 'Select + Start does not open the menu');
    await press(page, 9);
    assert.equal(await status(page) & IN_MENU, IN_MENU, 'Start opens the menu');
    await shot(page, 'menu');
    await press(page, 1);
    assert.equal(await status(page) & IN_MENU, 0, 'B closes it');

    await press(page, 9);
    await press(page, 12);          // up from the first entry: Quit
    await press(page, 0);
    await shot(page, 'quit');
    assert.equal(await page.evaluate(() => hooks.quit), 0);
    await press(page, 0);
    assert.equal(await page.evaluate(() => hooks.quit), 1, 'A answers yes');
    assert.equal(await status(page), 0);
    assert.deepEqual(await page.evaluate(() => hooks.fatal), []);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('touch: moves and turns, but not in the menu', async () => {
    const page = await boot();
    const before = await player(page);
    await page.evaluate(() => call('web_look', 0, 0));
    await page.evaluate(() => M.ccall('web_look', null, ['number', 'number'], [30, 10]));
    await page.waitForTimeout(200);
    const turned = await player(page);
    assert.ok(Math.abs(((before.yaw - turned.yaw + 540) % 360) - 180 - 30) <= 1, `30 degrees right: ${before.yaw} to ${turned.yaw}`);
    assert.ok(Math.abs(turned.pitch - before.pitch - 10) <= 1, `10 degrees down: ${before.pitch} to ${turned.pitch}`);

    await page.evaluate(() => call('web_move', 0, 1));
    await page.waitForTimeout(600);
    await page.evaluate(() => call('web_move', 0, 0));
    await page.waitForTimeout(300);
    const moved = await player(page);
    assert.ok(Math.hypot(moved.origin[0] - turned.origin[0], moved.origin[1] - turned.origin[1]) > 30, 'moved');

    await press(page, 9);
    await page.evaluate(() => { call('web_move', 0, 1); call('web_look', 40, 0); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { call('web_move', 0, 0); call('web_play'); });
    await page.waitForTimeout(200);
    assert.equal(await status(page) & IN_MENU, 0, 'web_play closes the menu');
    const after = await player(page);
    // whole numbers, cut: at rest they can still differ by one
    after.origin.forEach((v, i) => assert.ok(Math.abs(v - moved.origin[i]) <= 2, `did not move in the menu: ${moved.origin} to ${after.origin}`));
    assert.ok(Math.abs(after.yaw - moved.yaw) <= 1, 'the view does not turn in the menu');
    await page.close();
  });

  test('keys go by their position, and the mouse is only asked for when wanted', async () => {
    const page = await boot({ config: 'bind w "set crosshair 1"\nset crosshair 0\n', init: () => {
      window.asked = 0;
      Element.prototype.requestPointerLock = function () { window.asked++; };
    } });
    // The key in the place of W on a French keyboard types a Z
    const key = (type) => page.evaluate((t) => window.dispatchEvent(new KeyboardEvent(t, { code: 'KeyW', key: 'z', keyCode: 90, bubbles: true })), type);
    await key('keydown');
    await page.waitForTimeout(150);
    await key('keyup');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => cvar('crosshair')), '1');

    await page.evaluate(() => call('web_use_mouse', 0));
    await page.waitForTimeout(150);
    const quiet = await page.evaluate(() => window.asked);
    await page.mouse.click(300, 150);
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.asked), quiet, 'not asked for');
    await page.evaluate(() => call('web_use_mouse', 1));
    await page.waitForTimeout(150);
    await page.mouse.click(300, 150);
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => window.asked) > quiet, 'asked for');
    await page.close();
  });

  test('settings: variables, config.cfg and the console', async () => {
    const page = await boot({ config: 'set sensitivity "7"\n' });
    const result = await page.evaluate(() => {
      const before = cvar('sensitivity');
      const known = setCvar('s_volume', '0.25'), unknown = setCvar('nonsense', '1');
      call('web_write_config');
      return { before, known, unknown, missing: cvar('nonsense'), config: read('/qwasm2/baseq2/config.cfg') };
    });
    assert.equal(+result.before, 7);
    assert.equal(result.known, 1);
    assert.equal(result.unknown, 0);
    assert.ok(!result.missing);
    assert.match(result.config, /set s_volume "0\.25/);
    assert.match(result.config, /set sensitivity "7/);
    await page.evaluate(() => cmd('toggleconsole'));
    await until(page, `quakeStatus() & ${CONSOLE}`);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('a command that fails while paused does not take the engine down', async () => {
    const page = await boot();
    await page.evaluate(() => { call('web_pause', 1); cmd('error on purpose', 1); call('web_pause', 0); });
    await page.waitForTimeout(300);
    await page.evaluate((m) => cmd(`map ${m}`), first);
    await until(page, `quakeStatus() & ${IN_GAME}`);
    await page.close();
  });

  test('closes, and starts again on the same page', async () => {
    const page = await boot({ renderer: 'gles3' });
    await page.evaluate(() => { call('web_close'); });
    assert.equal(await status(page), 0);
    await page.evaluate(async (m) => {
      const canvas = document.createElement('canvas');
      canvas.id = 'canvas';
      document.getElementById('canvas').replaceWith(canvas);
      await start(['+set', 'vid_renderer', 'soft', '+map', m]);
    }, first);
    await until(page, `quakeStatus() & ${IN_GAME}`);
    assert.equal(await page.evaluate(() => cvar('vid_renderer')), 'soft', 'even with another renderer');
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('says when it cannot go on', async () => {
    const empty = await browser.newPage();
    await empty.route('**/data/*', (route) => route.fulfill({ status: 404 }));
    await empty.goto(base);
    await empty.waitForFunction('window.ready');
    await empty.evaluate(() => start([]).catch(() => {}));
    await until(empty, 'hooks.fatal.length === 1');
    await empty.close();
  });
});
