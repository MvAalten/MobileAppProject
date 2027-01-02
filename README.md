# Local-only fitness app

Weightlifting, food and running, fully offline. See [docs/concept.md](docs/concept.md).
Planning: [HealthApp Trello board](https://trello.com/b/EFdddkhb/healthapp).

## Development

Needs Node, Python 3.12+ and GNU make. On Windows, install make with
`winget install ezwinports.make`; the same commands then work in cmd, PowerShell and Git Bash.

| Command | What it does |
| --- | --- |
| `make setup` | `npm install` + Python venv in `.venv` with ruff and pytest |
| `make` | Start Metro and open the app in Expo Go (USB if plugged in, else Wi-Fi) |
| `make usb` / `make wifi` / `make tunnel` / `make web` | Pick a connection mode |
| `make android` | Start the emulator, build + install the dev build, start Metro; see [Android emulator](#android-emulator) |
| `make emulator` / `make avd` | Only start the emulator / only create it |
| `make release-smoke` | Install the release APK on the running emulator and launch it repeatedly; fails on a crash. **Deletes ALL app data (database, key) on the emulator.** Not part of `make check`; see [Release smoke check](#release-smoke-check) |
| `make check` | Lint + typecheck + tests + deps + release-manifest + op-sqlite + no-backup: run before every commit |
| `make lint` | ESLint for the app, ruff for `tools/` |
| `make format` | ruff autofix + format for Python |
| `make typecheck` | `tsc --noEmit` |
| `make test` | All tests: `test-py` (pytest for `tools/`), `test-deps` (`node --test` for `scripts/check-deps.js`), `test-release-manifest` (`node --test` for the no-network plugin and its guard), `test-op-sqlite`, `test-no-backup` (`node --test` for the no-backup plugin and its guard), `test-release-smoke` (`node --test` for the op-sqlite guard and the smoke script), `test-platform-guard` (`node --test` for the ESLint rule around `src/platform/`), `test-inspect-backup` (`node --test` for `scripts/inspect-backup.js`), `test-js` (Jest for the app in `src/`) |
| `make test-py` / `make test-deps` / `make test-release-manifest` / `make test-op-sqlite` / `make test-no-backup` / `make test-release-smoke` / `make test-platform-guard` / `make test-js` | Run one of the eight suites |
| `make deps` | Fail if a production dependency has a non-open-source license or is banned (Google/Firebase, telemetry, `expo-updates`); see `scripts/check-deps.js` |
| `make release-manifest` | Fail if release builds could get network permissions; see [No network in release builds](#no-network-in-release-builds) |
| `make op-sqlite` | Fail unless op-sqlite is pinned and built with SQLCipher only; see [Encrypted database](#encrypted-database) |
| `make no-backup` | Fail unless the app is excluded from cloud backup and device transfer; see [No backup or device transfer](#no-backup-or-device-transfer) |
| `make doctor` | `expo-doctor` |
| `make refdata-exercises-download` | Download free-exercise-db once (needs network). Checked against the pinned SHA-256 in `tools/refdata/exercises/source.py`; writes `tools/refdata/exercises/raw/` |
| `make refdata-exercises` | Rebuild `src/exercises/exercise-seed.json` from the committed raw files (offline). `make test-py` fails if it is stale |

No make? Use `npm run dev`, `npm run dev:usb`, `npm run check`, `npm run check:deps`, `npm run check:op-sqlite`, `npm run check:no-backup`, `npm test` (Jest), `npm run test:deps`, `npm run test:release-manifest`, `npm run test:op-sqlite`, `npm run test:release-smoke`, `npm run test:platform-guard`, `npm run test:no-backup`, etc. `npm run check` runs lint, typecheck, Jest, the script tests, the deps guard, the release-manifest guard, the op-sqlite guard and the no-backup guard, but not the Python tests (use `make check` for those).

CI runs `make check` on Linux and Windows for every pull request (`.github/workflows/check.yml`).

Python lives in `tools/` (reference-data build scripts) and is configured in `pyproject.toml`.

## Android emulator

Expo Go can't load native modules such as SQLCipher, so from the database ticket on the app runs as a
**development build**. The emulator avoids plugging in a phone.

One-time setup (about 5 GB in `~/Android/Sdk`, no Android Studio needed; Java 17–21 must be installed):

1. Download the command-line tools from <https://developer.android.com/studio#command-line-tools-only>
   and unzip them so that `~/Android/Sdk/cmdline-tools/latest/bin` exists
   (Windows: `%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin`).
2. Install the packages. This asks you to accept the Android SDK licences. Leave `--no-metrics` in:
   without it Google's Android CLI sends usage data.
   ```bash
   ~/Android/Sdk/cmdline-tools/latest/bin/android --no-metrics --sdk=$HOME/Android/Sdk sdk install \
     platform-tools emulator platforms/android-37.0 build-tools/37.0.0 ndk/27.1.12297006 \
     system-images/android-36/default/x86_64
   ```
3. `make avd` creates the emulator `fitness_api36`: a Pixel 7 on Android 16 (API 36) with the plain
   AOSP image, so no Google apps or Play services.

Then `make android` starts the emulator (if needed), builds the app, installs it and starts Metro.
The first build takes a few minutes; after that only JavaScript changes reload, until a native
dependency changes. `make emulator` only starts the emulator. Set `AVD=...` to use another emulator, and
`ANDROID_HOME` if the SDK is somewhere else. Linux needs `/dev/kvm` access for a fast emulator.

## No network in release builds

The app is local-only, so a release APK has no `android.permission.INTERNET`: the app process cannot
open network sockets. This is Android only; iOS has no per-app network permission, so on iOS the guard
is `make deps` (no networking or telemetry packages). `Linking` can still hand a URL to the browser,
which is a separate app. Debug builds keep INTERNET, because they load the JS bundle from Metro.

App code must not rely on remote URLs (images, fetch): they work in debug and fail only in release.

`/android` is generated, so this is done by the config plugin
[`plugins/with-no-internet-release.js`](plugins/with-no-internet-release.js) (registered in `app.json`).
During `npx expo prebuild` it writes `android/app/src/release/AndroidManifest.xml`, which marks every
network-related permission (`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`,
`ACCESS_LOCAL_NETWORK`, `CHANGE_NETWORK_STATE`, `CHANGE_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE`,
`NEARBY_WIFI_DEVICES`) with `tools:node="remove"`. Gradle's manifest merger applies that file to the
release variant only, and it also removes the permissions that libraries add (for example `expo-image`
adds INTERNET and ACCESS_NETWORK_STATE). The file carries a "Generated by" marker: hand edits to it are
overwritten. Run `npx expo prebuild --clean` after changing plugins.

`make release-manifest` (part of `make check`) checks that the plugin is registered in `app.json` and
writes a correct release manifest. It needs no Android SDK, but it does not prove the merged manifest
of a built APK. To check a real APK once an SDK is installed:

```bash
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
aapt dump permissions app/build/outputs/apk/release/app-release.apk
# or: apkanalyzer manifest permissions app/build/outputs/apk/release/app-release.apk
```

Neither command may list `android.permission.INTERNET`. The same commands on
`app-debug.apk` still list it.

## Platform interface

Feature code never imports Expo device modules or op-sqlite directly. Everything that touches the
device goes through `src/platform/` (import from `@/platform`), so the planned iOS port only has to
replace that layer. Each capability has an interface file, an Android implementation
(`*.device.ts`) and a web implementation (`*.device.web.ts`, which Metro uses for the web bundle):

| Capability | Interface | Android today | Library |
| --- | --- | --- | --- |
| Secret storage | `secret-store.ts` | `expo-secure-store` (Android Keystore); holds the database key | `expo-secure-store` (in use since ticket 4) |
| Files: private storage, temp files | `files.ts` | `expo-file-system`: `Paths.document`, temp files in `Paths.cache/tmp/` | `expo-file-system` (in use) |
| Biometrics / app lock | `biometrics.ts` | Class 3 biometric prompt; off below Android 9 | `expo-local-authentication` (AndroidX BiometricPrompt) |
| Crypto: random bytes, PBKDF2 | `crypto.ts` (`deviceCrypto`) | `SecureRandom`; `PBKDF2WithHmacSHA256` (Android 8.0+) | `expo-crypto`; local module `modules/pbkdf2` |
| GPS | `location.ts` | not implemented yet | Plan: local Expo module on `android.location.LocationManager` (not `expo-location`, which uses Play services) |
| Camera / barcode | `camera.ts` | not implemented yet | Plan: local Expo module on CameraX + `zxing-cpp` (not ML Kit) |

- Every capability object has `support`: `available`, `not-implemented` (methods reject with
  `NotImplementedError`) or `unavailable` (web; methods reject with `PlatformUnavailableError`).
- File paths are relative to the app-private folder (`exports/a.json`); absolute paths and `..` are
  rejected with `InvalidPathError`.
- **Guard:** ESLint (`no-restricted-imports`, in `eslint.config.js`, run by `make lint`/`make check`)
  fails on any import of `expo-secure-store`, `expo-file-system`, `expo-crypto`, `expo-location`,
  `expo-camera`, `expo-local-authentication`, `@op-engineering/op-sqlite` or the local `modules/pbkdf2` (or a subpath), and
  `no-restricted-syntax` on a `require(...)` or `import(...)` of one, outside
  `src/platform/`, `src/db/native.ts` and `src/db/native.web.ts`. Tests get mocked modules with
  `jest.requireMock(...)`. `make test-platform-guard` tests the rule itself.
- The GPS and camera tickets add their libraries. See
  `docs/decisions.md`, "Ticket: platform interface skeleton", for why each was picked.

## No backup or device transfer

Nothing of the app goes to Android cloud backup (Google Drive) or to device-to-device transfer (a new
phone set up from the old one, by cable or wirelessly). Users move their data with the app's own export
(a later ticket).

The config plugin [`plugins/with-no-backup.js`](plugins/with-no-backup.js) (registered in `app.json`)
does this during `npx expo prebuild`:

- `android:allowBackup="false"` (also `"allowBackup": false` in `app.json`). This turns off cloud backup
  and `adb backup` on every Android version.
- `android:dataExtractionRules="@xml/no_data_extraction_rules"` (Android 12+). This is still needed:
  on Android 12+ an app that targets API 31+ takes part in device-to-device transfer **even with
  `allowBackup="false"`**; only these rules can exclude its files there. They exclude every domain
  (`root`, `file`, `database`, `sharedpref`, `external`, `device_root`, `device_file`, `device_database`,
  `device_sharedpref`) in both `<cloud-backup>` and `<device-transfer>`.
- `android:fullBackupContent="@xml/no_backup_rules"` (Android ≤ 11), with the same excludes, in case
  `allowBackup` is ever turned back on.

The two XML files are written to `android/app/src/main/res/xml/` with a "Generated by" marker; the plugin
refuses to overwrite a file there without it. `expo-secure-store` has `configureAndroidBackup: false` in
`app.json`, so its plugin no longer writes its own rules (which only excluded `SecureStore.xml`).

`make no-backup` (part of `make check`) checks `app.json` and runs the plugin (and expo-secure-store's
plugin) without an SDK. To check a built APK:

```bash
BT=$ANDROID_HOME/build-tools/37.0.0
$BT/aapt dump xmltree app/build/outputs/apk/release/app-release.apk AndroidManifest.xml | grep -E 'allowBackup|fullBackupContent|dataExtractionRules'
$BT/aapt2 dump resources app/build/outputs/apk/release/app-release.apk | grep -A1 'xml/no_'
# release shortens resource paths (for example res/R4.xml); dump the file aapt2 printed:
$BT/aapt dump xmltree app/build/outputs/apk/release/app-release.apk res/R4.xml
```

`allowBackup` must be `0x0`, and the two references (`@0x7f…`) must be the ids that `aapt2` lists for
`xml/no_backup_rules` and `xml/no_data_extraction_rules`. In a debug APK the files keep their names
(`res/xml/no_data_extraction_rules.xml`). expo-secure-store's own `secure_store_*` XML files are still in
the APK (they come with the library) but nothing references them. On the emulator, `adb shell dumpsys package com.mvaalten.healthapp | grep flags`
must not list `ALLOW_BACKUP`, and `adb shell bmgr backupnow com.mvaalten.healthapp` must not back it up
(see `docs/decisions.md` for the full check).

iOS is not covered yet (iOS ticket).

## Encrypted database

All personal data goes into one SQLCipher-encrypted SQLite file, `fitness.db`, in the app's private
storage (`/data/data/com.mvaalten.healthapp/databases/` on Android). It uses
[`@op-engineering/op-sqlite`](https://github.com/OP-Engineering/op-sqlite) (MIT), built with SQLCipher
through the `"op-sqlite": { "sqlcipher": true }` block in `package.json`. Because this is native code,
the app needs a development build (`make android`), not Expo Go.

- `src/db/` holds the code. `openDatabase(key)` takes a raw 256-bit key (64 hex characters), opens the
  file with it and checks that SQLCipher is active (`PRAGMA cipher_version`) and that the file can be
  read. It throws `DatabaseOpenError` otherwise; it never falls back to an unencrypted database.
  The rest of `src/db/` reaches the device only through `src/db/native.ts` (op-sqlite, expo-crypto,
  expo-file-system, and the Keystore through the platform secret store), so tests mock that one file.
- **One connection per app run.** `getDatabase()` (`src/db/connection.ts`) gets the key and calls
  `openDatabase` on the first call; every later or concurrent call shares that connection, which stays
  open until the process ends. If opening fails, the next call tries again. The app never closes a
  working connection: with op-sqlite 19.0.8 a closed connection could crash a release build later
  (SIGABRT from `WorkerThread::shutdown()`), so a connection that fails its checks is closed but kept
  referenced. See `docs/decisions.md`, "Fix: release crash on startup".
- **The key lives in the Android Keystore.** On first launch `src/db/key-provider.ts` takes 32 bytes
  from the platform CSPRNG (`expo-crypto` `getRandomBytesAsync`, Android `SecureRandom`) and stores them as
  64 hex characters with [`expo-secure-store`](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)
  (MIT). That encrypts the value with AES-256-GCM under a key that is generated inside, and never leaves,
  the Android Keystore, and keeps only the ciphertext in `shared_prefs/SecureStore.xml`. Later launches read
  it back. Debug and release builds work the same way; there is no dev key any more. No biometric or PIN
  prompt is needed to read the key: the [app lock](#app-lock) is a screen in front of the app, not part
  of the key. The key is never logged or shown.
- **Nothing is backed up or transferred**, neither the database nor the encrypted key; see
  [No backup or device transfer](#no-backup-or-device-transfer). The Keystore key itself can never leave
  the device anyway.
- **`fitness.db` without a key is never overwritten.** If there is no key but `fitness.db` (or its `-wal`,
  `-shm` or `-journal` file) exists, no key is created and Settings shows
  `Storage: key missing - the database exists, but its key is not on this device, so it can't be opened. The file was left unchanged. To start over, clear the app's storage in Android Settings (Apps → this app → Storage → Clear storage). This deletes all data.`
  This happens with a database from the old dev key (ticket 3) or after the key was lost (for example the
  app data was restored without the Keystore). There is no way to recover such a file: without the key it
  cannot be read. Delete-all and import are later tickets. To start over on a device: Android Settings →
  Apps → this app → Storage → Clear storage. On the emulator: `adb shell pm clear com.mvaalten.healthapp`.
  Both delete all app data, including the database.
- **Schema migrations** (`src/db/migrate.ts`, list in `src/db/migrations/`) run on every open, after the
  encryption checks and before the connection is handed out. The schema version is `PRAGMA user_version`.
  - If migrations are pending, `fitness.db` is first checkpointed (`PRAGMA wal_checkpoint(TRUNCATE)`)
    and byte-copied to `fitness.db.pre-v<target>.bak` in the app-private `files/db-backups/` folder (not
    `databases/`: expo-file-system can't create files there). The copy is checked by
    attaching it with the same key before anything changes. Only the newest backup is kept.
  - Each migration runs in its own transaction, together with `PRAGMA user_version = N`. If one fails, it
    is rolled back, migrating stops, and the backup is kept.
  - A database from a newer app version is refused and left unchanged; schemas are never downgraded.
  - To add a migration: add `src/db/migrations/NNNN-<name>.ts` with the next version number and append
    it to `MIGRATIONS`. Never change a migration that has shipped.
  - The reasoning, including why copying the open file is safe, is in `docs/decisions.md`,
    "Ticket: migration system".
- Settings shows `Storage: encrypted (SQLCipher <version>) · schema v<N>` when it works, the `Storage: key missing - …` line
  above, `Storage: database is from a newer app version (…)` for a too-new file, `Storage: update failed - <message>`
  when a backup or migration step failed, `Storage: error - <message>` for other failures, and `Storage: not available on web` in the web build
  (it reads the shared connection and does not close it).
- To check the backup on the emulator (it must exist after the first launch and must not start with `SQLite format 3`):
  ```bash
  adb shell run-as com.mvaalten.healthapp ls -l databases/ files/db-backups/
  adb exec-out run-as com.mvaalten.healthapp cat files/db-backups/fitness.db.pre-v1.bak | head -c 16 | xxd
  ```
- To check on the emulator that the key is stored encrypted (the `ct` field is Base64 ciphertext, not
  64 hex characters):
  ```bash
  adb shell run-as com.mvaalten.healthapp cat shared_prefs/SecureStore.xml
  ```
- What ships: SQLCipher (BSD-3-Clause) as C source inside the op-sqlite npm package, and OpenSSL 3
  (Apache-2.0) from the Maven package `io.github.ronickg:openssl`, which Gradle downloads at build time.
  That AAR is a prebuilt binary from one maintainer's Maven Central namespace (a fork of Google's
  ndkports), not an official OpenSSL build. Its version is fixed only through the pinned op-sqlite
  version, and no checksum is verified yet. `make deps` only checks npm packages, so it does not see
  OpenSSL; see `docs/decisions.md`. Nothing is downloaded at runtime.
- `make op-sqlite` (part of `make check`) fails unless the `op-sqlite` block is exactly
  `{ "sqlcipher": true }` and op-sqlite is pinned to one exact version in both `package.json` and
  `package-lock.json`. Without the block the app would silently build plain SQLite, and other keys
  (`libsql`, `turso`) switch on prebuilt, network-capable binaries that ship inside the package.
- A `fitness.db` that is not encrypted with the expected key (for example a plaintext file) is
  rejected with an error. It is not migrated or deleted.
- iOS is not built or checked yet: there SQLCipher uses the `OpenSSL-Universal` CocoaPod.
- To check on the emulator that the file is encrypted (its first bytes must not be `SQLite format 3`):
  ```bash
  adb exec-out run-as com.mvaalten.healthapp cat databases/fitness.db | head -c 16 | xxd
  ```
- The op-sqlite version is pinned. After changing it or the `op-sqlite` block, rebuild with
  `npx expo prebuild --clean` / `make android`.

### Release smoke check

The release build can crash where the debug build does not (other timing, Hermes GC on background
threads). Jest cannot see that, so after changing anything in `src/db/` or upgrading op-sqlite, run:

```bash
npx expo prebuild --platform android --no-install
cd android && ./gradlew assembleRelease && cd ..
make emulator            # if it is not running yet
make release-smoke       # or: node scripts/release-smoke.js --apk path/to.apk --launches 20
```

`scripts/release-smoke.js` prints `WARNING: uninstalling <pkg> on <serial>: ALL app data (database, key) will be deleted`,
then uninstalls the app, installs the APK
and launches it `LAUNCHES` times (default 10) with a force-stop before each launch: the first launch
starts with no data, the rest read the existing key and database. Then it installs the APK again over
that data (`adb install -r`) and launches it `LAUNCHES` times more. A launch fails if the app's process
does not appear within about 2 s of the start, is not alive (or has a new pid) 6 s after the start
(`--wait` changes this), is not the resumed/focused activity (`dumpsys activity`), or if logcat shows a
`FATAL EXCEPTION`, `Fatal signal`/`SIGABRT` or an uncaught C++ exception for the app's pid or package.
`--keep-data` skips the fresh round, so nothing is uninstalled. A launch stuck on the splash screen, or an
ANR not yet shown, still counts as a pass. It exits 1 if any launch failed and 2 if a prerequisite (APK,
SDK, adb, emulator) is missing. Set `APK=...` to test another APK. It needs a running emulator, so it is not part of
`make check` or CI.

## App lock

Off by default. Settings → "Turn on app lock" asks for a 4–8 digit PIN twice. Code: `src/lock/`
(logic, no React), `src/components/app-lock-gate.tsx`, `lock-screen.tsx`, `pin-pad.tsx` and
`app-lock-settings.tsx`.

- **When it locks:** on every cold start, and when the app comes back after at least 30 s in the
  background (`LOCK_TIMEOUT_MS` in `src/lock/lock-state.ts`). On a cold start nothing of the app is
  mounted until the PIN is right; after that the screens stay mounted under the opaque lock screen,
  hidden from TalkBack and touches.
- **The PIN is stored as a PBKDF2-HMAC-SHA256 hash**: 600,000 iterations, 16-byte random salt, 32-byte
  result, compared in constant time. The record (`pbkdf2-sha256$<iterations>$<salt>$<hash>`) lives in
  the platform secret store under its own service `"app-lock"`, never in the database. About 0.8 s per
  check on the emulator. PBKDF2 comes from Android itself (`javax.crypto` `PBKDF2WithHmacSHA256`,
  Android 8.0+), through the small local Expo module in [`modules/pbkdf2/`](modules/pbkdf2); a
  known-answer test runs before the first real hash. On Android 7 the app lock is not offered.
- **Wrong PINs:** three are free, then 30 s, 1 min, 5 min, 15 min, 30 min, and 1 h for every later one.
  The count and the time are in the secure store too, so a restart does not reset them; the attempt is
  counted before the PIN is checked.
- **No reset.** A forgotten PIN cannot be reset; the lock screen points to "Delete all" (a later
  ticket), and until then to clearing the app's storage, which erases all data.
- **Fingerprint** (optional, only once a PIN exists): Settings → "Unlock with fingerprint", confirmed with
  one fingerprint prompt. Uses [`expo-local-authentication`](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/)
  (MIT, AndroidX `BiometricPrompt`, no Google Play services). Only Class 3 ("strong") biometrics,
  no device-PIN fallback: the app PIN is always the fallback. Needs Android 9+.
- **Permissions:** `USE_BIOMETRIC` is allowed (it was blocked in ticket 4); `USE_FINGERPRINT` stays
  blocked in `app.json`, see `docs/decisions.md`.
- **What it does not protect:** the database key does not depend on the PIN. The lock keeps people who
  pick up the unlocked phone out of the app; it does not add encryption. Blocking app-switcher
  thumbnails is a separate ticket.
- `src/lock/` imports no device module: `src/lock/index.ts` builds the backend from `@/platform`
  (`createSecretStore`, `biometrics`, and `deviceCrypto` for random bytes and PBKDF2). On web the
  lock is not available.

### Trying it on the emulator

Fingerprint unlock needs a device screen lock and an enrolled fingerprint:

```bash
adb shell locksettings set-pin 1111
adb shell am start -a android.settings.FINGERPRINT_ENROLL   # confirm 1111, "I agree"
adb -e emu finger touch 1                                   # repeat until "Fingerprint added"
```

In the app's fingerprint prompt, `adb -e emu finger touch 1` is the finger. To start over after a
forgotten PIN on the emulator: `adb shell pm clear com.mvaalten.healthapp` (deletes all app data).

## Barcodes (GTIN-14)

Barcodes are stored and looked up as 14-digit GTINs. The same rules exist twice: `src/barcode/gtin.ts`
for the scanner and `tools/refdata/gtin.py` for the reference-data build. Both test suites run the
shared vectors in `tools/refdata/tests/gtin_vectors.json`, so `make check` fails if they drift.
Change a rule in both files and add a vector.

- EAN-8, UPC-A, EAN-13 and GTIN-14 (ASCII digits, valid GS1 check digit) are left-padded to 14 digits.
  Only ASCII whitespace around the code is stripped; anything else is invalid.
- In-store, weighed or priced codes (GS1 prefix 02, 04 or 20–29, which includes UPC-A starting 2 or 4,
  and EAN-8 starting 0 or 2) are classified `restricted` and are never saved as a product barcode.
- UPC-E is expanded to UPC-A only when the scanner reports UPC-E (`{ upcE: true }` / `upc_e=True`);
  otherwise 8 digits are EAN-8.

`classifyBarcode` returns `product`, `restricted` or `invalid`; `normaliseGtin14` returns the GTIN-14
for products only. Reasons are in [docs/decisions.md](docs/decisions.md#ticket-gtin-14-normalisation).

## Expo template notes

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **src/app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
