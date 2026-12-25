# @wasm-gaming/qwasm2: build and test
#
#   make build-wasm  Quake II -> WebAssembly, in the pinned emsdk image (Docker)
#   make test        The tests on the build, in Chromium with the official demo's data
#   make preview     Play it at http://localhost:8041, with your own PAK files
#
# All build logic lives here (there are no npm scripts).

PORT ?= 8041

.PHONY: build-wasm build-wasm-ci test data demo preview clean help

build-wasm: ## Quake II -> WebAssembly via the pinned emsdk image (Docker) -> dist/qwasm2/
	bash scripts/build-docker.sh

build-wasm-ci: ## Same build, run directly (CI runs inside the emsdk container)
	bash scripts/build.sh

data: ## The official demo, for the tests -> .tmp/quake2-demo/
	bash scripts/fetch-demo.sh

test: ## The engine in Chromium (needs playwright, and `make data` or QUAKE2_DATA=<dir with pak0.pak>)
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
