# Works on Linux, macOS and Windows (GNU make; on Windows: winget install ezwinports.make).
# Recipes are plain commands without shell tricks, so they run the same in sh, cmd and PowerShell.
#
# Run the app in Expo Go on your phone
#   make            cable if a phone is plugged in, otherwise Wi-Fi
#   make usb        USB cable (needs adb + USB debugging on)
#   make wifi       same Wi-Fi: scan the QR code in Expo Go
#   make tunnel     any network (school / guest Wi-Fi that blocks devices)
#   make web        open in a browser window
#
#   make wifi PHONE=192.168.2.14   also adb-connect that phone and auto-open Expo Go
#   make PORT=8082                 use another Metro port
#
# Quality
#   make setup      install npm packages and the Python venv with ruff + pytest
#   make check      everything CI should run: lint + typecheck + tests + deps + release-manifest
#   make lint       ESLint (app) + ruff (tools/)
#   make format     ruff format + autofix for Python
#   make typecheck  tsc --noEmit
#   make test       all tests: test-py + test-deps + test-release-manifest + test-js
#   make test-py    pytest for tools/
#   make test-deps  node --test for scripts/check-deps.js
#   make test-release-manifest  node --test for the release-manifest plugin and guard
#   make test-js    Jest for the app (src/)
#   make deps       license + banned-package check of production dependencies
#   make release-manifest  release builds must not get network permissions (config plugin guard)
#   make doctor     expo-doctor
#
# No make on Windows? The app modes also work via npm: npm run dev, npm run dev:usb, ...

PORT ?= 8081
export PORT
export PHONE

ifeq ($(OS),Windows_NT)
  PYTHON ?= python
  VENV_BIN := .venv/Scripts
  EXE := .exe
else
  PYTHON ?= python3
  VENV_BIN := .venv/bin
  EXE :=
endif

VENV_PY := $(VENV_BIN)/python$(EXE)
RUFF := $(VENV_BIN)/ruff$(EXE)
NODE_STAMP := node_modules/.package-lock.json

.DEFAULT_GOAL := start
.NOTPARALLEL:
.PHONY: help start usb wifi tunnel web install setup venv \
        check lint lint-js lint-py format typecheck test test-py test-deps test-release-manifest test-js deps release-manifest doctor

help:
	@echo Run:     make [start] / usb / wifi / tunnel / web
	@echo Setup:   make setup
	@echo Quality: make check / lint / lint-js / lint-py / format / typecheck / test / test-py / test-deps / test-release-manifest / test-js / deps / release-manifest / doctor

# ---- run --------------------------------------------------------------

start: $(NODE_STAMP)
	node scripts/dev.js auto

usb: $(NODE_STAMP)
	node scripts/dev.js usb

wifi: $(NODE_STAMP)
	node scripts/dev.js wifi

tunnel: $(NODE_STAMP)
	node scripts/dev.js tunnel

web: $(NODE_STAMP)
	npx expo start --web --port $(PORT)

# ---- setup ------------------------------------------------------------

setup: install venv

install:
	npm install

$(NODE_STAMP): package.json
	npm install

venv: $(RUFF)

$(RUFF): requirements-dev.txt
	$(PYTHON) -m venv .venv
	$(VENV_PY) -m pip install --quiet --upgrade pip
	$(VENV_PY) -m pip install --quiet -r requirements-dev.txt

# ---- quality ----------------------------------------------------------

check: lint typecheck test deps release-manifest

lint: lint-js lint-py

lint-js: $(NODE_STAMP)
	npx expo lint

lint-py: $(RUFF)
	$(RUFF) check .
	$(RUFF) format --check .

format: $(RUFF)
	$(RUFF) check --fix .
	$(RUFF) format .

typecheck: $(NODE_STAMP)
	npx tsc --noEmit

test: test-py test-deps test-release-manifest test-js

test-py: $(RUFF)
	$(VENV_PY) -m pytest

test-deps:
	node --test scripts/check-deps.test.js

test-release-manifest: $(NODE_STAMP)
	node --test plugins/with-no-internet-release.test.js scripts/check-release-manifest.test.js

test-js: $(NODE_STAMP)
	npx jest

deps: $(NODE_STAMP)
	node scripts/check-deps.js

release-manifest: $(NODE_STAMP)
	node scripts/check-release-manifest.js

doctor: $(NODE_STAMP)
	npx expo-doctor
