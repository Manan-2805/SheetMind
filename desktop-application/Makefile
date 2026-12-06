.DEFAULT_GOAL := help

UV ?= uv
NPM ?= npm
NODE ?= node
POWERSHELL ?= powershell.exe
VERSION ?= 0.1.0
API_PORT ?= 8000
PREVIEW_PORT ?= 4173
DATASET_SIZE ?= small
DATASET_SEED ?= 20251206
PREVIEW_BUILD ?= --build
COMPOSE ?= docker compose
PREVIEW = $(COMPOSE) -p sheetmind-desktop-preview -f compose.preview.yml
export PREVIEW_PORT
export SHEETMIND_BUILD_VERSION = $(VERSION)

ifeq ($(OS),Windows_NT)
PACKAGE_PLATFORM := windows
else ifeq ($(shell uname -s),Darwin)
PACKAGE_PLATFORM := macos
else ifeq ($(shell uname -s),Linux)
PACKAGE_PLATFORM := linux
endif

PACKAGE_COMMAND_linux = bash build-linux.sh "$$SHEETMIND_BUILD_VERSION"
PACKAGE_COMMAND_macos = bash build-macos.sh "$$SHEETMIND_BUILD_VERSION"
PACKAGE_COMMAND_windows = $(POWERSHELL) -NoProfile -ExecutionPolicy RemoteSigned -File build-windows.ps1
PACKAGE_TARGETS := build-linux build-macos build-windows

.PHONY: help setup setup-backend setup-frontend setup-electron dev api ui electron test test-data lint format-check typecheck pylint doctor check build package preview preview-logs preview-stop $(PACKAGE_TARGETS)

help:
	@printf '%s\n' \
		'Desktop targets' \
		'  setup                     Sync Python, frontend and Electron dependencies' \
		'  dev                       Start the complete desktop app' \
		'  api [API_PORT=8000]       Start only the Python API' \
		'  preview                  Build and start the desktop browser preview with Docker' \
		'  preview-logs / preview-stop Follow or stop the preview' \
		'  ui / electron             Start Vite or Electron separately' \
		'  test                      Run the backend test suite' \
		'  test-data                 Generate seeded Excel and CSV test data' \
		'  lint / format-check / typecheck / check' \
		'  pylint / doctor           Run additional backend or React diagnostics' \
		'  build                     Build the frontend into frontend/dist' \
		'  package [VERSION=0.1.0]   Build the native installer into electron/dist' \
		'  build-linux / build-macos / build-windows  Build on the corresponding host OS'

setup: setup-backend setup-frontend setup-electron

setup-backend:
	cd backend && $(UV) sync --locked

setup-frontend:
	$(NPM) --prefix frontend ci

setup-electron:
	$(NPM) --prefix electron ci

dev:
	cd frontend && $(NODE) desktop-dev.mjs

api:
	cd backend && $(UV) run --locked --no-sync python -B main.py $(API_PORT)

preview preview-logs preview-stop: export COMPOSE_DISABLE_ENV_FILE = 1

preview:
	$(PREVIEW) up $(PREVIEW_BUILD) -d --wait

preview-logs:
	$(PREVIEW) logs --tail=100 --follow

preview-stop:
	$(PREVIEW) stop

ui:
	$(NPM) --prefix frontend run dev -- --host localhost --port 5173 --strictPort

electron:
	$(NPM) --prefix electron start

test:
	cd backend && $(UV) run --locked --no-sync python -B -m unittest discover -s tests -v

test-data:
	cd backend && $(UV) run --locked --no-sync python -B scripts/generate_test_data.py --size "$(DATASET_SIZE)" --seed "$(DATASET_SEED)"

lint:
	cd backend && $(UV) run --locked --no-sync ruff check .
	cd frontend && $(NPM) run lint

format-check:
	cd backend && $(UV) run --locked --no-sync ruff format --check .
	cd frontend && $(NPM) run format

typecheck:
	cd frontend && $(NPM) exec --offline -- tsc -b --noEmit

pylint:
	cd backend && $(UV) run --locked --no-sync python -B -m pylint main.py models routers schemas services

doctor:
	cd frontend && $(NPM) exec --offline -- react-doctor

check: test lint format-check typecheck

build:
	$(NPM) --prefix frontend run build

ifdef PACKAGE_PLATFORM
package: build-$(PACKAGE_PLATFORM)
else
package:
	$(error Native packaging is available on Linux, macOS, and Windows.)
endif

$(PACKAGE_TARGETS): build-%:
	$(if $(filter $(PACKAGE_PLATFORM),$*),$(PACKAGE_COMMAND_$*),$(error Run $@ on a native $* host.))
