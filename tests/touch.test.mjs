// Quake II by touch, in the demo page, on an emulated phone: several fingers through Chromium's own
// input, so that what the page prevents is really prevented. Data: browser.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { dataFile, serve, shot, spy } from './browser.mjs';

let site;
before(async () => { site = await serve(''); });
after(() => site?.close());

async function phone(viewport) {
  const context = await site.browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(() => {
    window.locks = 0;
    Element.prototype.requestPointerLock = () => { window.locks++; };
  });
  await spy(page);
  await page.goto(`${site.url}index.html`);
  await page.evaluate(async () => {
    const { Qwasm2Play, QWASM2_SPEC } = await import('./qwasm2/qwasm2.sdk.js');
    QWASM2_SPEC.config.renderer.default = 'soft'; // without a graphics card, several times faster
    const { resume } = Qwasm2Play.prototype;
    Qwasm2Play.prototype.resume = function (...args) { window.quake = this; return resume.apply(this, args); };
    const { press } = Qwasm2Play.prototype;
    window.presses = [];
    Qwasm2Play.prototype.press = function (...args) { presses.push(args.join(' ')); return press.apply(this, args); };
  });
  assert.equal(await page.locator('#files').getAttribute('accept'), null, 'phones grey out a .pak');
  await page.locator('#files').setInputFiles(dataFile('pak0.pak'));
  await page.locator('#play').tap({ timeout: 25_000 });
  await page.locator('[data-id=new]').tap();
  await page.locator('[data-id=skill0]').tap();

  const cdp = await context.newCDPSession(page);
  const down = new Map();
  const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, [x, y]]) => ({ id, x, y })) });
  page.finger = {
    down: (id, x, y) => (down.set(id, [x, y]), send('touchStart')),
    move: (id, x, y) => (down.set(id, [x, y]), send('touchMove')),
    up: (id) => (down.delete(id), send('touchEnd')),
  };
  // a tap skips the film
  await page.waitForFunction('window.quake?.status.cinematic || window.quake?.status.inGame', null, { timeout: 25_000 });
  for (let i = 0; i < 20 && !(await page.evaluate(() => quake.status.inGame)); i++) {
    await page.finger.down(9, 300, 300);
    await page.finger.up(9);
    await page.waitForTimeout(700);
  }
  await page.waitForFunction('quake.status.inGame', null, { timeout: 25_000 });
  await page.waitForTimeout(500);
  // as the phone does it, which also works in fullscreen
  page.turn = (width, height) =>
    cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true, screenWidth: width, screenHeight: height });
  page.middle = async (selector) => {
    const box = await page.locator(selector).boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  /** Where the player is and looks. */
  page.player = () => page.evaluate(() => { const [x, y, z, pitch, yaw] = viewpos(); return { origin: [x, y, z], angle: [pitch, yaw] }; });
  /** Time as the game sees it: a slow machine draws few frames, and the player stops after so many. */
  page.frames = (count) => page.evaluate(async (n) => { while (n--) await new Promise(requestAnimationFrame); }, count);
  page.pressed = () => page.evaluate(() => presses.splice(0));
  return { context, page };
}
const apart = (a, b) => Math.hypot(a.origin[0] - b.origin[0], a.origin[1] - b.origin[1]);
const turned = (a, b) => ((b.angle[1] - a.angle[1] + 540) % 360) - 180;

describe('touch', { concurrency: 2 }, () => {
  test('on its side: walk, look, fire and change weapon, with several fingers', async () => {
    const { context, page } = await phone({ width: 844, height: 390 });
    const { finger, middle, player } = page;
    await page.locator('.q2-touch').waitFor();
    await shot(page, 'touch-landscape');
    assert.equal(await page.evaluate(() => document.fullscreenElement?.className), 'q2-app', 'the whole screen');
    for (const button of await page.locator('.q2-touch button').all()) {
      const box = await button.boundingBox();
      assert.ok(box.width >= 48 && box.height >= 48 && box.x >= 0 && box.y >= 0 && box.x + box.width <= 844 && box.y + box.height <= 390, JSON.stringify(box));
    }

    const first = await player();
    await finger.down(1, 600, 120); // look: right and down
    for (let i = 1; i <= 10; i++) await finger.move(1, 600 + i * 10, 120 + i * 3);
    await page.waitForTimeout(200);
    const looked = await player();
    assert.ok(Math.abs(turned(first, looked) + 40) < 4, `turned ${turned(first, looked)}`);
    assert.ok(Math.abs(looked.angle[0] - first.angle[0] - 12) < 3, `down ${looked.angle[0]}`);
    for (let i = 9; i >= 0; i--) await finger.move(1, 600 + i * 10, 120 + i * 3); // and back: lava is that way
    await finger.up(1);
    await page.waitForTimeout(200);
    const back = await player();
    assert.ok(Math.abs(turned(first, back)) < 2, `back ${turned(first, back)}`);

    await finger.down(2, 150, 250); // walk, and go on looking
    await finger.move(2, 150, 200);
    await finger.down(3, 600, 120);
    await finger.move(3, 580, 120);
    await page.waitForTimeout(400);
    await shot(page, 'touch-walking');
    const walked = await player();
    assert.ok(apart(back, walked) > 60, `walked ${apart(back, walked)}`);
    assert.ok(Math.abs(turned(back, walked) - 8) < 3, `turned ${turned(back, walked)}`);
    assert.ok(Math.abs(walked.angle[0] - back.angle[0]) <= 1, `the view stays where it was put: ${back.angle} to ${walked.angle}`);
    await finger.up(3);
    await finger.up(2);
    await page.waitForTimeout(700);
    await page.frames(30);
    const stopped = await player();
    await page.frames(20);
    assert.ok(apart(stopped, await player()) < 2, 'lifted, it stops');

    await page.pressed();
    const [x, y] = await middle('[data-control=attack]'); // fire while turning
    await finger.down(4, x, y);
    await finger.move(4, x - 30, y);
    await page.waitForTimeout(300);
    assert.deepEqual(await page.pressed(), ['attack true']);
    await finger.up(4);
    assert.deepEqual(await page.pressed(), ['attack false']);
    assert.ok(turned(stopped, await player()) > 6);

    await finger.down(5, ...(await middle('[data-control=jump]')));
    let highest = 0;
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(50);
      highest = Math.max(highest, (await player()).origin[2] - stopped.origin[2]);
    }
    await finger.up(5);
    assert.ok(highest > 10, `jumped ${highest}`);
    for (const control of ['nextWeapon', 'previousWeapon', 'crouch', 'useItem', 'nextItem', 'objectives']) {
      await page.pressed();
      await finger.down(5, ...(await middle(`[data-control=${control}]`)));
      await page.waitForTimeout(60);
      await finger.up(5);
      assert.deepEqual(await page.pressed(), [`${control} true`, `${control} false`]);
    }
    await page.waitForTimeout(300);
    await shot(page, 'touch-objectives');

    assert.equal(await page.evaluate('locks'), 0, 'no mouse is asked for');
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('upright: the picture above, the pause button, nothing left pressed', async () => {
    const { context, page } = await phone({ width: 390, height: 844 });
    const { finger, middle, player } = page;
    const screen = (name) => page.waitForFunction((n) => document.querySelector('.q2-app').dataset.screen === n, name);
    const picture = await page.locator('canvas').boundingBox();
    assert.ok(picture.y + picture.height <= 844 * 0.6, 'the controls are under it');
    await shot(page, 'touch-portrait');

    await finger.down(1, 100, 700);
    await finger.move(1, 100, 640);
    await page.waitForTimeout(200);
    await finger.down(2, ...(await middle('[data-pause]')));
    await finger.up(2);
    await screen('pause');
    assert.equal(await page.locator('.q2-touch').isVisible(), false);
    await shot(page, 'touch-pause');
    await finger.up(1);
    await page.locator('[data-id=continue]').tap();
    await screen('game');
    await page.waitForTimeout(700);
    await page.frames(30);
    const at = await player();
    await page.frames(20);
    assert.ok(apart(at, await player()) < 2, 'the stick held on pausing is let go');

    // upright it is never fullscreen: turned it is, and turned back it is not, still playing
    const full = (yes) => page.waitForFunction((want) => (document.fullscreenElement !== null) === want, yes);
    const pause = async () => {
      await finger.down(6, ...(await middle('[data-pause]')));
      await finger.up(6);
      await screen('pause');
    };
    await full(false);
    await pause();
    assert.equal(await page.locator('[data-id=fullscreen]').count(), 0);
    await page.locator('[data-id=continue]').tap();
    await screen('game');
    await full(false);
    await page.turn(844, 390);
    await finger.down(6, 600, 120);
    await finger.up(6);
    await full(true);
    await page.turn(390, 844);
    await full(false);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.querySelector('.q2-app').dataset.screen), 'game');

    // on its side, the phone's Back pauses; going on is in fullscreen again
    await page.turn(844, 390);
    await finger.down(6, 600, 120);
    await finger.up(6);
    await full(true);
    await page.evaluate(() => document.exitFullscreen());
    await screen('pause');
    await page.locator('[data-id=continue]').tap();
    await screen('game');
    await full(true);
    // left from the menu, it stays left
    await pause();
    await page.locator('[data-id=fullscreen]').tap();
    await full(false);
    await page.locator('[data-id=continue]').tap();
    await screen('game');
    await page.waitForTimeout(300);
    await full(false);
    await page.turn(390, 844);
    await page.waitForTimeout(300);

    // a tap starts a saved game, a long press deletes it
    await page.evaluate(() => quake.save('save9'));
    await finger.down(3, ...(await middle('[data-pause]')));
    await finger.up(3);
    await screen('pause');
    await page.locator('[data-id=load]').tap();
    await screen('saves');
    await finger.down(4, ...(await middle('[data-id=save9]')));
    await screen('confirm');
    await finger.up(4);
    await page.locator('[data-id=yes]').tap();
    await screen('saves'); // the autosave is still there
    assert.equal(await page.locator('[data-id=save9]:not([disabled])').count(), 0);
    await page.locator('[data-act=back]').tap();
    await screen('pause');
    await page.locator('[data-id=continue]').tap();
    await screen('game');

    assert.equal(await page.evaluate('locks'), 0, 'no mouse is asked for');

    // a keyboard takes the controls away, a touch brings them back
    await page.keyboard.press('KeyW');
    await page.locator('.q2-touch').waitFor({ state: 'hidden' });
    await finger.down(5, 200, 200);
    await finger.up(5);
    await page.locator('.q2-touch').waitFor();
    assert.deepEqual(page.errors, []);
    await context.close();
  });
});
