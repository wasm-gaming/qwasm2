# qwasm2

Quake II in the browser, as a [wasm-gaming](https://github.com/wasm-gaming) engine: the engine, its
SDK, and an app with its menus. Not released yet (see [ROADMAP/](ROADMAP/)).

It is [GMH-Code/Qwasm2](https://github.com/GMH-Code/Qwasm2) (Yamagi Quake II) at a pinned revision,
plus the changes in `patches/` and the C files in `engine/`:

- WebGL 2, or the original software renderer, also as the way out where there is no WebGL 2;
- saved games kept by the page, the autosave of each level included;
- pause, size, settings and exit in the hands of the page;
- gamepads read from the browser, and what a page needs to draw touch controls;
- keys read by position in game, so that WASD works on any keyboard layout.

No game data is included: the player brings `pak0.pak`, of the official demo or the full game, and
`pak1.pak` and `pak2.pak` if they have them. Not supported: mission packs, multiplayer, music.

## Use

```js
import Qwasm2SDK from '@wasm-gaming/qwasm2';

const play = await new Qwasm2SDK({ config: { aspect: '16:9' } })
  .assets({ pak0: () => readPak0(), pak1: …, pak2: … })  // bytes, or thunks
  .storage({ namespace: 'quake2' })                      // OPFS qwasm2/quake2/
  .mount(document.querySelector('#stage'))
  .start({ skill: 1 });                                  // nothing: Quake II's demos and menu
```

`start({ load: 'save1' })` and `start({ map: 'base2', skill: 2 })` also work, and calling
`play.restart(…)` later changes level in place.

| | |
| --- | --- |
| Session | `pause(owner)`, `resume(owner)`, `status`, `levels`, `renderer`, `destroy()` |
| Saves | `save(slot)` (also while paused), `load(slot)`, `listSaves()`, `deleteSave(slot)`; before starting, `readSaves(namespace)` and `removeSave(namespace, slot)`. `save0` is the engine's autosave |
| Controls | `setControls({ keys, buttons })`, with the ids of `QWASM2_CONTROLS` |
| Touch | for controls of your own: `move(right, forward)`, `look(right, down)`, `press(control, down)`, and `useMouse(false)` |
| Mouse | captured by a click, or `capturePointer()`; Escape lets it go |
| Picture | `snapshot()`, a small JPEG; each save has its own, and its date |
| Events | the contract's, and `saves`, `settings`, `pointer`, `quit` |

Settings are in `QWASM2_SPEC.config`: `renderer` is fixed once started; `aspect`, `resolution`,
`renderFilter`, `gamma`, `volume`, `sensitivity`, `invertLook` and `alwaysRun` apply while playing.
The ones a player changes in Quake II's own menus arrive with the `settings` event.

A saved game is one file, `<slot>.tar`, with the files Quake II writes.

The five files of the engine (`qwasm2.js`, `qwasm2.wasm`, `ref_gles3.wasm`, `ref_soft.wasm`,
`game_baseq2.wasm`) have to stay together.

### The app

`@wasm-gaming/qwasm2/app` is the whole game with its menus, for a launcher: start screen with the
saved games, pause menu, settings with remapping, fullscreen, touch controls, in English and Spanish.
It implements `EngineApp` of `@wasm-gaming/engine-specs`: `mount(target, host)`. Leaving the game, or
hiding the page, keeps the player's place in the slot `auto`. `src/demo/index.html` is the smallest host.

One engine per page: after `destroy()`, or `quit`, start the next one on a new page or iframe.

## Play it

```bash
make build
```

```bash
make preview
```

Then open <http://localhost:8041> and choose your PAK files, or the official demo's `.exe`: they stay
in the browser.

## Build and test

`make build` needs Docker and writes `dist/qwasm2/`. For the SDK and the app alone, without Docker:
`make build-sdk`.

```bash
make data
```

```bash
make test
```

The tests run in Chromium (`playwright` must be resolvable) with the official demo, or with your own
data: `QUAKE2_DATA=<directory with pak0.pak> make test`.

## Release

`Build` runs all of this on every push, and deploys the demo to GitHub Pages from `main`. `Release`,
started by hand on `main` with the kind of version bump, publishes to npm and makes a GitHub
release with `qwasm2.tar.gz`, which is what the launcher downloads.

## Changing a patch

Clone upstream at the revision in `scripts/build.sh`, apply `patches/` with `git am`, amend or add
commits, and write them back with `git format-patch --zero-commit --no-signature -N`.

## License

GPL-2.0-or-later, as Quake II: see [LICENSE](LICENSE), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
for what else is in the binary.

## Working here

[AGENTS.md](AGENTS.md) and [STACK.md](STACK.md) have the conventions, [RECORD/](RECORD/) the decisions.
