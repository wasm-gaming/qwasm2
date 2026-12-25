// What the browser tests share: the built package and the game data over HTTP, and Chromium.
// Data: QUAKE2_DATA=<dir with pak0.pak...>, else the official demo in .tmp/quake2-demo.
// SHOTS=<dir> also writes a picture of each step.
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = join(import.meta.dirname, '..');
const DATA = process.env.QUAKE2_DATA ?? join(ROOT, '.tmp/quake2-demo');
const SHOTS = process.env.SHOTS;
const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };

export async function serve(html) {
  assert.ok(existsSync(join(DATA, 'pak0.pak')), `no pak0.pak in ${DATA}: run make data`);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    // the package at the root and, as in the demo, under qwasm2/
    const file = path.startsWith('/data/') ? join(DATA, path.slice(6)) : join(ROOT, 'dist', path === '/index.html' ? '' : 'qwasm2', path.replace(/^\/(qwasm2\/)?/, ''));
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  return {
    browser,
    url: `http://127.0.0.1:${server.address().port}/`,
    async close() {
      await browser.close();
      server.close();
    },
  };
}

export const dataFile = (name) => join(DATA, name);
export const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });

/** Two levels that the data has: the demo's are not the full game's. */
export const maps = () => (statSync(dataFile('pak0.pak')).size < 100e6 ? ['demo1', 'demo2'] : ['base1', 'base2']);

/**
 * Lets the tests see the engine inside the app: `M`, its module, and `log`, what it prints.
 * And `viewpos()`, the player's place and view, as Quake II prints them.
 */
export async function spy(page) {
  await page.route(/\/qwasm2\.js$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `import create from '${new URL(route.request().url()).pathname}?real';
      window.log = [];
      window.viewpos = () => {
        const seen = log.length;
        M.ccall('web_command', 'number', ['string', 'number'], ['viewpos', 1]);
        return log.slice(seen).join(' ').match(/position: (-?\\d+) (-?\\d+) (-?\\d+), angles: (-?\\d+) (-?\\d+)/).slice(1).map(Number);
      };
      export default async (o) => (window.M = await create({ ...o, print: (t) => { log.push(t); } }));`,
  }));
}
