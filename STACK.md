# STACK.md

Project-specific rules for `qwasm2`. The generic ones are in [`AGENTS.md`](./AGENTS.md).

## What this is

Quake II in the browser: [GMH-Code/Qwasm2](https://github.com/GMH-Code/Qwasm2) (Yamagi Quake II) as
a wasm-gaming engine. Sibling of [wasm-gaming/qwasm](https://github.com/wasm-gaming/qwasm), whose
layout and conventions it follows. The plan is the latest directory in `ROADMAP/`.

## Layout

- `patches/`: our changes to upstream's files, one per topic. `engine/`: our own C files, compiled in.
- `scripts/`: the pinned build. `tests/`: Chromium on the built engine.
- `src/qwasm2.*.ts`: the SDK, on engine-specs: options, controls, picture size, saved games, and the engine itself.
- `src/app/`: the app, plain JS and CSS on the SDK. `src/demo/`: its smallest host (`make preview`).
- Output in `dist/`, git-ignored: the engine, two renderers and the game, which must stay together.

## Verification commands

- `make build-wasm`: the engine, from scratch, in the pinned emsdk image (Docker, about a minute).
  Needed after a change in `patches/`, `engine/` or `scripts/`. `DOCKER_EXTRA_ARGS` helps behind a proxy.
- `make data`, once: the official demo, for the tests.
- `make test`: builds the SDK first; needs Playwright. `QUAKE2_DATA=<dir>` runs it on other data, such as the full game's.

To change a patch: apply them all to a clone of upstream at the pinned revision, one commit each,
and write them again with `git format-patch --zero-commit --no-signature -N`.

## Boundaries

- **No game data in the repository, the package, the demo or CI artifacts**: no PAK, nor anything
  extracted from one. The player brings it.
- Upstream and the toolchain are pinned to exact revisions. Upgrading one is its own change.
- Changes to upstream's files are patches; one that does not apply stops the build.
- The code is GPL-2.0-or-later; what the binary carries is listed in the third-party notices.

## Git workflow

- Work on a branch. Pull requests, merges to `main` and releases are the owner's decision.
