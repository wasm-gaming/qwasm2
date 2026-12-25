# STACK.md

Project-specific rules for `qwasm2`. The generic ones are in [`AGENTS.md`](./AGENTS.md).

## What this is

Quake II in the browser: [GMH-Code/Qwasm2](https://github.com/GMH-Code/Qwasm2) (Yamagi Quake II) as
a wasm-gaming engine. Sibling of [wasm-gaming/qwasm](https://github.com/wasm-gaming/qwasm), whose
layout and conventions it follows. The plan is the latest directory in `ROADMAP/`.

## Verification commands

None yet: there is no code. Milestone 1 of the plan adds the build and its tests, and lists the
commands here.

## Boundaries

- **No game data in the repository, the package, the demo or CI artifacts**: no PAK, nor anything
  extracted from one. The player brings it.
- Upstream and the toolchain are pinned to exact revisions. Upgrading one is its own change.
- Changes to upstream's files are patches; one that does not apply stops the build.
- The code is GPL-2.0-or-later; what the binary carries is listed in the third-party notices.

## Git workflow

- Work on a branch. Pull requests, merges to `main` and releases are the owner's decision.
