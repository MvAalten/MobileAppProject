# Weightlifting

One free, open-source app for weightlifting, food and running that is **local-only**:
no accounts, no servers, no cloud, no analytics, no internet. All user data stays
encrypted on the phone. Android first (Google-free, APKs, GrapheneOS-ready), iOS later.

Concept and stress test: https://claude.ai/artifact/BmsvvWCvKQNAgV64FySVNS

## Principles

- **Local-only:** release builds have no INTERNET permission.
- **No Google:** no Play Services, ML Kit, Firebase or Play Store.
- **Encrypted:** personal data in SQLCipher, key in Android Keystore / iOS Keychain.
- **No tracking:** no analytics, no crash reporting, no user counts.
- **Free forever:** no ads, no purchases, no subscription. MIT licence.
- **Portable:** encrypted export file, delete-all in one tap.

## Run it

```bash
npm install
make up          # phone over USB/Wi-Fi, opens in Expo Go
```

Expo Go is enough until phase 1 adds native modules (op-sqlite + SQLCipher).
After that you need a dev build: `npm run android` (needs a JDK and the Android SDK).

## Release builds

`APP_VARIANT=release` turns on the local-only manifest (see `plugins/with-local-only.js`):
INTERNET removed, cloud backup and device transfer excluded. Check every release with:

```bash
aapt dump permissions app-release.apk   # must not list INTERNET
```

## Roadmap

| Phase | Content | Status |
|---|---|---|
| 0. Scaffold | Expo app, tabs, local-only Android config | done |
| 1. Core | Encrypted DB, key handling, app lock, export/import, delete, migrations | next |
| 2. Lifting | Exercises, templates, set types, rest timer, history, PRs, graphs | |
| 3. First release | Signed APK on GitHub + Obtainium, GrapheneOS test | |
| 4. Food | NEVO + Open Food Facts pipeline, search, presets, macros/micros | |
| 5. Scanners | ZXing barcodes, Tesseract label scanner | |
| 6. Running | GPS service, filtering, PRs, canvas routes | |
| 7. Stores and polish | IzzyOnDroid, F-Droid prep, CSV, accessibility | |
