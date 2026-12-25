# qwasm2

Quake II in the browser: [GMH-Code/Qwasm2](https://github.com/GMH-Code/Qwasm2) (Yamagi Quake II)
as a [wasm-gaming](https://github.com/wasm-gaming) engine. **Work in progress**: the engine and its
SDK are built and tested; the app and the demo are the next milestones of the [plan](ROADMAP/).

It ships no game data: you bring `pak0.pak`, from the official demo or from the full game.

```js
import Qwasm2SDK from '@wasm-gaming/qwasm2';

const play = await new Qwasm2SDK()
  .assets({ pak0: () => readPak('pak0.pak') })   // and pak1, pak2
  .storage({ namespace: 'quake2' })              // saves in OPFS qwasm2/quake2/, one .tar each
  .mount(document.querySelector('#stage'))
  .start({ skill: 1 });                          // nothing: Quake II's demos and menu

await play.save('save1');
```

```sh
make build        # the engine (needs Docker) and the SDK
make preview      # a bare test page, at http://localhost:8041
```

- [`AGENTS.md`](AGENTS.md) and [`STACK.md`](STACK.md): rules, layout and commands.
- [`RECORD/`](RECORD/): project memory.

GPL-2.0-or-later, as Quake II's source code.
