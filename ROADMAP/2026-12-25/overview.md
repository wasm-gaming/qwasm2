# qwasm2 — Quake II as a wasm-gaming engine

Status: **proposal, awaiting the owner's approval.** No engine code is written yet.

## Goal

Quake II (1997) in the browser as one more engine of the family: a self-contained ESM package on the
wasm-gaming contract, with its own app, playable from play.germade. The player brings `pak0.pak`
(the demo's or the full game's) and, for the full game, `pak1.pak` and `pak2.pak` (the 3.20 update).

Upstream: [GMH-Code/Qwasm2](https://github.com/GMH-Code/Qwasm2), pinned at
`c9ab09343d587ee36392aaefe29755e9a149e3af` (2026-04-18), Yamagi Quake II 8.60 on SDL2.

## What the feasibility check showed

It is feasible. The unpatched C source builds with `emscripten/emsdk:6.0.2` and runs the official
demo in Chromium. Details in the record `2026-12-25.quake2-engine`. Compared with Quake:

| Already in upstream | Still to do, as in qwasm |
| --- | --- |
| WebGL 2 renderer (`gles3`) besides the software one | Saves handed to the SDK instead of IndexedDB |
| Widescreen (`horplus`) | A bridge for commands, cvars, pause and state |
| Size change while running (`vid_restart`) | Touch hooks (analog move, look) |
| Scaling of HUD, menus and console (cvars) | The page in charge of start, exit and pointer lock |
| Gamepad through SDL (detected; sticks unproven) | SDK, app, demo, CI, release |

## Scope

| In | Out, for now |
| --- | --- |
| Quake II: demo and full game | Mission packs and mods: each needs its game code built to WASM |
| WebGL 2 renderer by default, software as the fallback | OpenGL 1 renderer: needs GL4ES, adds nothing here |
| Keyboard + mouse, gamepad, touch | Multiplayer (upstream has no WebSocket support) |
| Saved games kept in OPFS | Music: the engine plays OGG, off by default; a follow-up |
| Sound effects | The 2023 re-release's data |

## Milestones

1. **Engine build**. `scripts/build.sh` with everything pinned, no embedded data, ES module factory:
   - two renderers and the game as side modules, as upstream does; `gl1` and GL4ES left out;
   - persistence, start and exit handed to the page, through hooks;
   - the C bridge, and the touch hooks from the start, not afterwards as in qwasm;
   - the gamepad: find out whether the sticks work through SDL; if not, port `web_gamepad.c`;
   - tests on the engine with the demo's data; `STACK.md` gets the commands.
2. **SDK**. `Qwasm2SDK` / `Qwasm2Play` on engine-specs, modelled on qwasm's:
   - assets `pak0` (required), `pak1` and `pak2` (optional);
   - saves are directories of several files here, mirrored to OPFS `qwasm2/<namespace>/`;
   - config: renderer, aspect, resolution, gamma, sensitivity, always run, volume.
3. **App**. qwasm's app adapted: start screen, pause menu, settings with remapping, touch, en / es,
   fullscreen on a phone only on its side.
4. **Demo, CI and release**. Demo page, GitHub Pages, npm, third-party notices.
5. **Launcher**. A Quake II card in play.germade, with its own record there.

```mermaid
gantt
    title qwasm2 - order of work
    dateFormat YYYY-MM-DD
    section Engine
    Build, patches, bridge :a1, 2026-12-26, 1d
    section Package
    SDK and tests          :b1, after a1, 1d
    App with touch         :b2, after b1, 1d
    section Delivery
    Demo, CI, release      :c1, after b2, 1d
    Card in play.germade   :c2, after c1, 1d
```

The chart shows order and dependencies. One day per bar is the chart's unit, one review by the
owner per milestone; it is not an effort estimate. Dates move with the approval.

## Risks

- **Speed is unknown.** WebGL cannot be judged without a GPU, and none is available here. The
  software renderer gave 37 frames per second at 1280x720 on this machine: a fallback, not the default.
- **The renderer is chosen before the start.** Upstream documents that WebGL 2 cannot be left or
  entered while running, so changing it in the settings means starting the engine again.
- **Memory on phones.** The full `pak0.pak` is 184 MB and is held in memory, besides a 128 MB heap
  that grows.
- **Side modules**: the package is several `.wasm` files that must be found next to each other from
  any host, the launcher's included. If that gives trouble, linking all statically is the way out,
  not tried yet.
- **Test data.** We know of no free replacement like LibreQuake. The tests would download the official demo
  archive in CI and extract it there, publishing nothing. The demo has only three levels; the full
  game can only be checked by hand, with the owner's files.

## Needed from the owner

- Approval of this plan, its scope, and CI downloading the official demo for the tests.
- For checking the full game: `pak0.pak`, `pak1.pak` and `pak2.pak`. Not a blocker for milestone 1.
- A try on a real computer and a real phone as soon as milestone 1 has a page to open.
- npm: the first publish by hand, then the trusted publisher, at milestone 4.
