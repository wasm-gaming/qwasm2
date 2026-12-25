# @wasm-gaming/qwasm2: build and test
#
#   make build       The package: engine + SDK -> dist/qwasm2/
#   make build-sdk   TypeScript only (fast, no Docker) -> dist/qwasm2/
#   make build-wasm  Quake II -> WebAssembly, in the pinned emsdk image (Docker)
#   make test        The tests on the build, in Chromium with the official demo's data
#   make preview     Play it at http://localhost:8041, with your own PAK files
#
# All build logic lives here (package.json has no scripts).

BIN := node_modules/.bin
PORT ?= 8041
SPECS := node_modules/@wasm-gaming/engine-specs

.PHONY: build build-sdk typecheck build-wasm build-wasm-ci test data demo preview clean help

node_modules: package.json
	npm install
	@touch node_modules

build: build-wasm build-sdk demo ## The package and the demo -> dist/

build-sdk: node_modules ## The SDK: TypeScript -> dist/qwasm2/ (no WASM)
	$(BIN)/tsc -p tsconfig.json
	# The contract's runtime travels beside the SDK, imported relatively: the package
	# loads from any static server, with no bundler and no import map.
	cp $(SPECS)/dist/engine-specs.js dist/qwasm2/engine-specs.js
	node scripts/localize-specs.mjs dist/qwasm2
	cp LICENSE THIRD_PARTY_NOTICES.md dist/qwasm2/
	# The app: plain JS and CSS, which imports the SDK next to it
	mkdir -p dist/qwasm2/app
	cp src/app/app.js src/app/touch.js src/app/app.css dist/qwasm2/app/

typecheck: node_modules ## Type-check the SDK
	$(BIN)/tsc -p tsconfig.json --noEmit

build-wasm: ## Quake II -> WebAssembly via the pinned emsdk image (Docker) -> dist/qwasm2/
	bash scripts/build-docker.sh

build-wasm-ci: ## Same build, run directly (CI runs inside the emsdk container)
	bash scripts/build.sh

data: ## The official demo, for the tests -> .tmp/quake2-demo/
	bash scripts/fetch-demo.sh

test: build-sdk demo ## The SDK and the engine in Chromium (needs playwright, and `make data` or QUAKE2_DATA=<dir with pak0.pak>)
	node --test tests/*.test.mjs

demo: ## A page to play it with your own PAK files -> dist/index.html
	cp src/demo/index.html dist/index.html

preview: demo ## Serve dist/ at http://localhost:$(PORT)
	python3 -m http.server $(PORT) --bind 127.0.0.1 --directory dist

clean: ## Remove build outputs
	@if [ -d dist ]; then find dist -mindepth 1 -delete; fi

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-14s %s\n", $$1, $$2}'

.DEFAULT_GOAL := help
