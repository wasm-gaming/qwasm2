# qwasm2

Quake II in the browser: [GMH-Code/Qwasm2](https://github.com/GMH-Code/Qwasm2) (Yamagi Quake II)
as a [wasm-gaming](https://github.com/wasm-gaming) engine. **Work in progress**: the engine builds
and is tested; the SDK, the app and the demo are the next milestones of the [plan](ROADMAP/).

It ships no game data: you bring `pak0.pak`, from the official demo or from the full game.

```sh
make build-wasm   # the engine, needs Docker
make preview      # a bare test page, at http://localhost:8041
```

- [`AGENTS.md`](AGENTS.md) and [`STACK.md`](STACK.md): rules, layout and commands.
- [`RECORD/`](RECORD/): project memory.

GPL-2.0-or-later, as Quake II's source code.
