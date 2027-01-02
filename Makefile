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
# Run the dev build on the Android emulator (needs the Android SDK, see README)
#   make android    start the emulator, build + install the app, start Metro
#   make emulator   only start the emulator (and wait until it has booted)
#   make avd        create the emulator once (AVD=fitness_api36)
#   make release-smoke  install the release APK on the running emulator and launch it
#                   2 x LAUNCHES times (default 10); fails on a crash.
#                   WARNING: uninstalling <pkg> on <serial>: ALL app data (database, key) will be deleted
#                   (node scripts/release-smoke.js --keep-data skips the fresh round and keeps the data)
#                   APK=path/to.apk to test another APK. Not part of make check (needs an emulator).
#
#   make wifi PHONE=192.168.2.14   also adb-connect that phone and auto-open Expo Go
#   make PORT=8082                 use another Metro port
#
# Quality
#   make setup      install npm packages and the Python venv with ruff + pytest
#   make check      everything CI should run: lint + typecheck + tests + deps + release-manifest + op-sqlite + no-backup
#   make lint       ESLint (app) + ruff (tools/)
#   make format     ruff format + autofix for Python
#   make typecheck  tsc --noEmit
#   make test       all tests: test-py + test-deps + test-release-manifest + test-op-sqlite + test-no-backup + test-release-smoke + test-platform-guard + test-js
#   make test-py    pytest for tools/
#   make test-deps  node --test for scripts/check-deps.js
#   make test-release-manifest  node --test for the release-manifest plugin and guard
#   make test-op-sqlite  node --test for the op-sqlite guard
#   make test-no-backup  node --test for the no-backup plugin and guard
#   make test-release-smoke  node --test for the release smoke script (no emulator needed)
#   make test-platform-guard  node --test for the ESLint rule that keeps device modules in src/platform/
#   make test-inspect-backup  node --test for scripts/inspect-backup.js (decrypts a backup made on the emulator)
#   make test-js    Jest for the app (src/)
#   make deps       license + banned-package check of production dependencies
#   make release-manifest  release builds must not get network permissions (config plugin guard)
#   make op-sqlite  op-sqlite must be pinned and built with SQLCipher only
#   make no-backup  nothing may go to cloud backup or device transfer (config plugin guard)
#   make doctor     expo-doctor
#
# Reference data (exercise library, see docs/decisions.md)
#   make refdata-exercises-download  download free-exercise-db once (needs network; SHA-256 pinned)
#   make refdata-exercises           rebuild src/exercises/exercise-seed.json from the committed raw files (offline)
#
# No make on Windows? The app modes also work via npm: npm run dev, npm run dev:usb, ...

PORT ?= 8081
export PORT
export PHONE

LAUNCHES ?= 10
APK ?= android/app/build/outputs/apk/release/app-release.apk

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
.PHONY: help start usb wifi tunnel web android emulator avd release-smoke install setup venv \
        check lint lint-js lint-py format typecheck test test-py test-deps test-release-manifest test-op-sqlite test-no-backup test-release-smoke test-platform-guard test-inspect-backup test-js deps release-manifest op-sqlite no-backup doctor \
        refdata-exercises-download refdata-exercises

help:
	@echo Run:     make [start] / usb / wifi / tunnel / web
	@echo Android: make android / emulator / avd / release-smoke
	@echo "release-smoke WARNING: uninstalling <pkg> on <serial>: ALL app data (database, key) will be deleted"
	@echo Setup:   make setup
	@echo Data:    make refdata-exercises-download (network, once) / make refdata-exercises (offline rebuild)
	@echo Quality: make check / lint / lint-js / lint-py / format / typecheck / test / test-py / test-deps / test-release-manifest / test-op-sqlite / test-no-backup / test-release-smoke / test-platform-guard / test-inspect-backup / test-js / deps / release-manifest / op-sqlite / no-backup / doctor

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

android: $(NODE_STAMP)
	node scripts/android.js run

emulator:
	node scripts/android.js emulator

avd:
	node scripts/android.js avd

release-smoke:
	node scripts/release-smoke.js --apk "$(APK)" --launches $(LAUNCHES)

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

check: lint typecheck test deps release-manifest op-sqlite no-backup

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

test: test-py test-deps test-release-manifest test-op-sqlite test-no-backup test-release-smoke test-platform-guard test-inspect-backup test-js

test-py: $(RUFF)
	$(VENV_PY) -m pytest

test-deps:
	node --test scripts/check-deps.test.js

test-release-manifest: $(NODE_STAMP)
	node --test plugins/with-no-internet-release.test.js plugins/with-secure-window.test.js scripts/check-release-manifest.test.js

test-op-sqlite:
	node --test scripts/check-op-sqlite.test.js

test-no-backup: $(NODE_STAMP)
	node --test plugins/with-no-backup.test.js scripts/check-no-backup.test.js

test-release-smoke:
	node --test scripts/release-smoke.test.js

test-inspect-backup:
	node --test scripts/inspect-backup.test.js

test-platform-guard: $(NODE_STAMP)
	node --test scripts/platform-import-guard.test.js

test-js: $(NODE_STAMP)
	npx jest

deps: $(NODE_STAMP)
	node scripts/check-deps.js

release-manifest: $(NODE_STAMP)
	node scripts/check-release-manifest.js

op-sqlite:
	node scripts/check-op-sqlite.js

no-backup: $(NODE_STAMP)
	node scripts/check-no-backup.js

doctor: $(NODE_STAMP)
	npx expo-doctor

# ---- reference data ---------------------------------------------------

refdata-exercises-download:
	$(PYTHON) tools/refdata/exercises/download.py

refdata-exercises:
	$(PYTHON) tools/refdata/exercises/build_seed.py
