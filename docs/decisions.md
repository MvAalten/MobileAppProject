# Decisions

Small choices made while building tickets, each with the alternative and the reason.

## Ticket: Set up React Native project with only open-source modules

- **Gym is the `index` route (opens at `/`)**, instead of a separate `gym.tsx` plus an `index` redirect. Lifting is the MVP, and a redirect would add a hidden tab to both tab bars. The start-screen setting can add a redirect later.
- **Tab order is Food, Gym, Running, Settings**, as in the ticket, even though the app opens on Gym.
- **Tabs are defined once in `src/constants/tabs.ts`**, not hard-coded in both `app-tabs.tsx` and `app-tabs.web.tsx`. This keeps the native and web tab bars in sync.
- **Tab icons are bundled PNGs (24/48/72 px) rendered from hand-written SVGs in `assets/images/tabIcons/src/`**, instead of `expo-symbols`/Material Symbols or a vector-icon font. They work offline on Android, iOS and web, need no extra dependency, and can be regenerated with `rsvg-convert`.
- **Web tab bar accessibility:** the container has `role="tablist"`, and each tab's `Pressable` has `role="tab"` and `aria-selected={isFocused}`. These are the React Native `role` and `aria-*` props, which are typed in RN 0.88 and mapped to DOM attributes by react-native-web 0.21. The older `accessibilityRole` and `accessibilityState` props were not used.
- **The web tab bar moved to the bottom, with tinted icons.** The starter placed it at the top with a "Docs" external link. A bottom bar matches the native tabs, and the external link was dropped because the app makes no network calls.
- **The animated splash overlay was removed and the splash screen hides on its own.** The alternative was to keep `preventAutoHideAsync` plus a manual `hideAsync`, but nothing loads at startup yet.
- **Removed `expo-web-browser`, `expo-device`, `expo-symbols`, `expo-glass-effect` and `@expo/ui` from `package.json`.** Nothing imports them. `expo-glass-effect` is still installed as a dependency of `expo-router`.
- **Kept `react-native-reanimated`, `react-native-worklets` and `react-native-gesture-handler`**, although no app code imports them now. They are optional peers of `expo-router`, are configured by `babel-preset-expo`, and will be needed for gestures and animation. Removing them would cause churn for no license or privacy gain, since all three are MIT.
- **Kept `expo-image`, `expo-status-bar`, `expo-system-ui`, `expo-splash-screen`, `expo-font`, `expo-constants` and `expo-linking`.** They are used (expo-image draws the web tab icons), they are `app.json` plugins, or the router and runtime need them.
- **Deleted `scripts/reset-project.js`, its npm script and the README section about it**, because the starter is gone.
- **`check-deps.js` reads production packages from `package-lock.json` (`packages`)**, not from `npm ls` (review round 1). It skips the root `""`, `dev` entries and `link: true` entries. `devOptional` entries are checked (review round 2), because they can ship through an optional production parent. The package name is taken from the path after the last `node_modules/`. The lockfile also lists optional platform packages that are not installed on this machine, so the check gives the same result on Linux and Windows and needs no child process. Licenses (review round 2): for an installed package, both the lockfile `license` and the installed `package.json` license must be present and allowed. Before this round the lockfile value overrode the manifest, so a lockfile `MIT` with an installed `GPL-3.0` passed. A package that is not installed is judged on the lockfile license only.
- **No failure when the lockfile and manifest licenses differ as text but both are allowed** (for example `MIT` vs `(MIT)`, or a legacy `{ type }` object vs a string). npm normalises the lockfile value, so a text comparison would fail on harmless formatting differences. What matters is that each value passes the allowlist.
- **The guard fails (exit 1) if `package.json` `dependencies` differ from the lockfile root `packages[""].dependencies`**, and exits 2 if `package-lock.json` is missing. A stale lockfile would otherwise be checked instead of what will actually be installed.
- **Unverified optional packages:** an optional package that is not installed on this platform and has no license in the lockfile is still ban-checked by name. It is listed as "unverified" and does not fail the check. A non-optional package that is not installed and has no license in the lockfile fails ("run npm ci"). An installed package with a missing or disallowed license fails. The checked and unverified counts are always printed.
- **The ban check runs on every name a package has**: the installed manifest `name`, the lockfile path name (with scope), the lockfile `name` field (where npm records alias targets) and the target of a direct `npm:` alias in `package.json`. This stops a banned package from passing under an alias. An installed package whose `package.json` has no `name` is a violation.
- **Banned patterns match whole words of the package name (split on `@ / . _ -`)**, not raw substrings. This avoids false positives such as `gms` in `pragmas` or `segment` in `segmented-control`. The cost is that a name like `firebaseui` with no separator would not match, and `react-ga` does not match `react-ga4`, so `react-ga4` is listed separately.
- **Extended banned list (review round 1):** `google`, `googleapis`, `googlemaps`, `google-analytics`, `admob`, `appcenter`, `code-push`, `applicationinsights`, `logrocket`, `rollbar`, `onesignal`, `gtag`, `react-ga` (plus `react-ga4`) and `expo-tracking-transparency`. `gcp` was added after checking that no package in the current lockfile, dev included, matches it. `google` also bans `@expo-google-fonts/*`. This is intended: those packages are meant for loading Google Fonts, and the app bundles its own fonts.
- **`expo-updates` also matches `expo-updates-*` packages (for example `expo-updates-interface`).** This is the conservative choice. Allow a package explicitly if one is ever needed.
- **`caniuse-lite` (CC-BY-4.0) is allowed through a per-package `LICENSE_EXCEPTIONS` entry**, instead of adding CC-BY-4.0 to the allowlist. It is a browser-support data table used by the build toolchain, not code. Allowing CC-BY-4.0 globally would let any CC-BY package in.
- **License expressions:** `OR` needs one allowed option and `AND` needs all of them. In `X WITH Y`, `Y` must look like an SPDX exception (it contains "exception" and is not a license id on the allowlist), and `X` must be allowed. Exceptions only add permissions. `X+` ("or any later version") is always rejected, because later versions are unknown licenses (review round 1). `UNLICENSED`, `SEE LICENSE IN …`, a missing license and unparsable expressions all fail. A legacy `licenses` array is treated as `AND`.
- **The root project is skipped** by the license check, because it is private and its license is the repo's `LICENSE` file.
- **The `expo-router`/`expo` version mismatch reported by `expo-doctor` was left alone.** It comes from a newer SDK 58 patch release and is unrelated to this ticket. Upgrading belongs in its own change.

### Tests

- **`check-deps.js` is tested with the built-in `node:test` in `scripts/check-deps.test.js`**, instead of Jest. The script is plain CommonJS with no dependencies, so the test needs none either. Run with `npm run test:deps` / `make test-deps`. The CLI tests copy the script into a temp directory (`os.tmpdir()`) with fixture `package.json`/lockfile and run it as a child process, so exit codes 0/1/2 are tested without touching the repo or the network.
- **Jest only runs `src/**/*.test.ts(x)`** (`testMatch` in `package.json`), instead of the default pattern. This keeps the `node:test` file in `scripts/` out of Jest. App tests live in `src/__tests__/`, not next to the screens, because everything in `src/app/` is a route and a test file there would become one.
- **Jest uses `jest-expo` with `@testing-library/react-native` 14**, as in the SDK 58 docs. `render`/`fireEvent` are async in RNTL 14, so tests `await` them. `@types/jest` is added to `tsconfig.json` `types`.
- **Path aliases and CSS are mapped in `moduleNameMapper`** (`@/` to `src/`, `@/assets/` to `assets/`, `.css` to an empty stub). `jest-expo` does not read `tsconfig` paths, and `theme.ts` imports `global.css`, which Jest cannot parse.
- **The route-file test reads `src/app/` with `fs`** instead of importing each screen, so it catches a tab without a route and a route without a tab with no router setup.
- **`make test` runs `test-py`, `test-deps` and `test-js` as separate targets**, instead of one long recipe. Each can be run alone, and all are plain commands that work in sh, cmd and PowerShell.
- **`tsconfig.json` `types: ["jest","node"]`**, instead of a separate `tsconfig.test.json`. `describe`/`it`/`expect` and Node globals are then visible in app code too. Accepted because it is the standard setup from the Expo docs and `tsc --noEmit` stays one command. A `tsconfig.test.json` would keep app code free of test globals but needs a second typecheck.
- **The native tab bar test mocks `expo-router/native-tabs`** (`NativeTabs` and `Trigger` with `Label`/`Icon` as recording stubs) and renders the real `AppTabs`, instead of a source-text assertion. It was practical, and it checks one trigger per `Tabs` entry with matching name and label.
- **The web tab bar test mocks `expo-router/ui` and renders the real `AppTabs`**, with a `jest.fn` `TabTrigger` that records `name`/`href` (test review round 1), instead of rendering the real router, which needs navigation state and route files and makes the test slow and fragile. The tablist is checked on the rendered tree root, because RNTL role queries only find accessible elements and a plain `View` is not one.
- **The icon test accepts a number or an object**: Metro gives a number for `require('x.png')`, jest-expo gives an object.

### Process

- **Reviewers and the test writer ran on Sonnet, the builder on Opus.** Alternative: Opus for every agent. Chosen to stay inside the user's plan limit (no usage credits) while keeping the strongest model on the code itself.
- **Two reviewers disagreed on how to treat uninstalled optional packages without a license.** Chosen: count them as "unverified" (still ban-checked) instead of failing, because failing would break `make check` on every platform for a gap that does not exist in today's lockfile.
- **A license mismatch between lockfile and manifest does not fail when both are allowed**, against one reviewer's suggestion, because npm rewrites license strings and harmless formatting differences would fail.
- **The native tab test renders `AppTabs` with a mock** instead of a source-level assertion, siding with the reviewer who called the source check brittle; it is stronger and matches the web test.

## Ticket 2: Remove INTERNET permission in release builds

- **A local config plugin (`plugins/with-no-internet-release.js`) writes `android/app/src/release/AndroidManifest.xml` with `tools:node="remove"`**, instead of listing the permission in `app.json` `android.blockedPermissions`. `blockedPermissions` applies to every variant, so debug builds could no longer reach Metro. A build-type manifest is merged with priority over `src/main` and over library manifests, so it also removes the INTERNET that `expo-file-system` and `expo-image` add.
- **The plugin uses `withDangerousMod`**, because no typed mod writes a manifest for a non-main source set. It only writes one new file and never edits generated files.
- **The plugin is plain CommonJS (`.js`)**, instead of TypeScript as in the Expo plugin guide. A `.ts` plugin needs `tsx` and an `app.config.ts`; plain JS loads from `app.json` with no extra dependency.
- **Release removes all eight network-related permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `ACCESS_LOCAL_NETWORK`, `CHANGE_NETWORK_STATE`, `CHANGE_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE` and `NEARBY_WIFI_DEVICES`** (the last four added in review round 1). Without INTERNET the others have no use and only reveal or change network state. Today only `expo-image` adds one of them (ACCESS_NETWORK_STATE, for Glide's connectivity monitor). Glide checks that permission before using it and falls back to no monitor, so removing it does not crash. Removing a permission that no manifest declares is a no-op, so the list also covers libraries added later. Alternative: scan the library manifests in `node_modules` and remove only what is declared. Rejected because the fixed list is cheaper and needs no scan.
- **Debug and `debugOptimized` keep INTERNET**, since both load the bundle from Metro. Only the `release` build type is changed. A new build type added later would need its own entry.
- **Idempotent and safe:** the file is rewritten only when its contents differ. The plugin refuses (throws during prebuild) to overwrite a release manifest that lacks its marker comment, so it never silently clobbers a file another plugin wrote.
- **Exported pure helpers** (`buildReleaseManifest`, `writeReleaseManifest`, `RELEASE_REMOVED_PERMISSIONS`, `RELEASE_MANIFEST_PATH`), so tests can check the XML and file writing without running prebuild.
- **Guard `scripts/check-release-manifest.js` (`make release-manifest`, part of `make check` and `npm run check`).** It fails if `app.config.js`, `.ts`, `.mjs`, `.cjs` or `.json` exists, and checks that `app.json` registers the plugin. It runs the plugin's Android mod against a temp `android/` folder and checks that the file lands at the literal path `android/app/src/release/AndroidManifest.xml`, that the XML is well-formed and declares the tools namespace, that every `<uses-permission>` in it is a `tools:node="remove"`, and that each of its own hard-coded list of eight permissions is removed. It also checks that a second run changes nothing and that nothing is written to `src/main` or `src/debug`. Alternative: run `expo prebuild` in CI. Rejected because it is slower, rewrites `app.json`/`package.json` (it adds `android.package` and changes the `android`/`ios` npm scripts) and still cannot prove the merged manifest without an Android SDK. Checking the real APK with `aapt`/`apkanalyzer` is documented in the README for when an SDK is available.
- **`android.package` was not added to `app.json`**, although `expo prebuild` adds `com.anonymous.MobileAppProject` on first run. Choosing the real application id is a separate decision. The prebuild changes to `app.json` and `package.json` were reverted after verification.
- **The guard checks a hard-coded list of all eight permissions (review round 1)**, instead of the plugin's exported `RELEASE_REMOVED_PERMISSIONS`. If the guard read the export, shrinking the plugin's list would still pass. It also fails if any `<uses-permission>` in the overlay is not a remove, if the XML is not well-formed (a small tag-balance check with one `<manifest>` root, so no XML parser dependency), or if the file is not at the literal path `android/app/src/release/AndroidManifest.xml` (built with `path.join`, not from the plugin's `RELEASE_MANIFEST_PATH`).
- **The guard fails if `app.config.js`, `.ts`, `.mjs`, `.cjs` or `.json` exists (review round 1).** Expo then uses that file instead of `app.json`, and the registration check would be checking the wrong config. Alternative: evaluate the dynamic config. Rejected because a `.ts` config needs a loader, and the project uses `app.json` only.
- **The overwrite-refusal message says "delete that file or add its entries to RELEASE_REMOVED_PERMISSIONS" (review round 1)**, instead of "merge its contents into the plugin", because it names the concrete fix.
- **README states the limits (review round 1):** Android only (iOS has no per-app network permission; there the guard is `make deps`). The claim is that the app process cannot open sockets, because `Linking` can still hand a URL to the browser. App code must not use remote URLs, since they work in debug and fail only in release. The guard does not prove the merged APK manifest (`aapt` does). Run prebuild with `--clean` after changing plugins. Edits to a marked file are overwritten.
- **Not changed (review round 1):** `pluginRegistered` does not accept the plugin path without `.js`, because a mismatch fails safe. Build types are not read from the generated Gradle file, because `android/` is gitignored and absent in CI; the gap is documented above. A CRLF rewrite of the file on Windows is harmless, because the file is untracked and keeps its marker.

### Tests

- **Two `node:test` files, same pattern as `check-deps.test.js`:** `plugins/with-no-internet-release.test.js` (plugin) and `scripts/check-release-manifest.test.js` (guard). Run by `make test-release-manifest` / `npm run test:release-manifest`, which `make test` (now test-py + test-deps + test-release-manifest + test-js), `make check` and `npm run check` include. Jest ignores them because its `testMatch` is `src/**`.
- **Temp dirs from `fs.mkdtempSync(os.tmpdir())`, removed in `afterEach`; paths built with `path.join`, no shell.** The plugin test runs the real default export and its android dangerous mod against a temp `android/` folder, so it needs no `expo prebuild`.
- **The plugin test imports the guard's `EXPECTED_REMOVED`** and asserts set equality with `RELEASE_REMOVED_PERMISSIONS`, so the two lists cannot drift apart silently.
- **Guard failure modes are tested on the exported pure functions** (`manifestProblems`, `xmlStructureProblem`, `pluginRegistered`), with one case per permission. The guard CLI is run against the real repo (exit 0), and `main()` is tested against temp roots with stub plugins (see the next bullet). 
- **`main({ root, pluginPath })` is exported and takes options (test review round 1)**, instead of reading only the fixed `ROOT`. Defaults keep the CLI identical. Tests pass a temp root and a stub CommonJS plugin, and capture `console.error`, to assert exit code 1 and the exact `FAIL` message for each `app.config.*` file, an unregistered plugin, a plugin that drops INTERNET, one that writes to `src/main`, a non-idempotent one and one that writes nothing, plus one passing case and cleanup of the guard's temp dir. A function argument was chosen over an env var, which would be hidden global state. Alternative: a broken copy of the repo run through the CLI. Rejected as slower and it needs the whole repo copied.
- **Behaviour pinned as is:** `pluginRegistered` needs the exact string `./plugins/with-no-internet-release.js` (string or array form), and a nameless `<uses-permission tools:node="remove"/>` is not flagged because it is harmless.

### Final pass (ticket 2)

- **The coordinator fixed the last three nits directly**, instead of starting another agent round: the README test rows now list `test-release-manifest`; `test-release-manifest` now depends on `$(NODE_STAMP)` like `test-js`, so a fresh clone installs first; and a comment in `main()` explains that the plugin always comes from this repo unless `pluginPath` is given. The comment is there because tests rely on that behaviour, so changing it would break them. All three are wording or wiring changes with no change in behaviour, and `make check` passes after them.
- **The cleanup tests run with `os.tmpdir()` pointed at a private folder** (TMPDIR, and TEMP/TMP on Windows). Before, they compared `release-manifest-*` folders in the shared temp folder, and the test writer saw one `make check` fail while other agents ran the guard at the same time. Deleting the guard's `rmSync` still makes both tests fail. The roundabout line search in the MARKER-position test was left as it is, because it works.

## Android emulator and development build

- **SDK without Android Studio**, in `~/Android/Sdk` (the Android Studio default, so Studio would find it later). Only the command-line tools, about 5 GB. Alternative: Android Studio, which brings an IDE the project doesn't need.
- **System image `android-36;default;x86_64`**, the plain AOSP image without Google APIs or Play Store. It matches the app's no-Google rule, and the app needs no Play services. API 36 is the project's `targetSdk`.
- **`--no-metrics` on every Android CLI call.** The 2026 `sdkmanager` hands off to Google's "Android CLI", which collects usage data by default. The README setup command keeps the flag in.
- **Android package id `com.mvaalten.healthapp`** in `app.json`. `expo prebuild` otherwise invents `com.anonymous.mobileappproject`, and the id can't change once the app is installed or published. Named after the GitHub account and the Trello board. Change it in this PR if you want another id.
- **`npm run android` is now `expo run:android`** (prebuild rewrote it, and it's correct for a development build). `ios` became `expo run:ios`, which only works on a Mac.
- **`scripts/android.js` instead of shell scripts or editing your shell profile**: the make targets find the SDK themselves (`ANDROID_HOME`, `ANDROID_SDK_ROOT`, or the default folder per OS) and set it only for the command they run, so it works the same in fish, zsh, cmd and PowerShell.
- **No `expo-dev-client` yet.** A plain debug build loads JavaScript from Metro through `adb reverse`, which is enough for the emulator. The dev client adds a launcher UI, and can be added when it's needed.

## Ticket 3: op-sqlite + SQLCipher encrypted database

- **`@op-engineering/op-sqlite` 19.0.8 with `"op-sqlite": { "sqlcipher": true }` in `package.json`**, instead of `expo-sqlite` with its SQLCipher option. op-sqlite is the library the data model was planned around, it is a JSI/new-architecture turbo module that works with RN 0.88, and it needs no Expo config plugin: its Gradle file reads the `op-sqlite` block from the app's `package.json` during the build. Installed with `npx expo install`, which is not in Expo's version map and so wrote `^19.0.8`.
- **Pinned to exactly `19.0.8`**, instead of the `^19.0.8` range that `npx expo install` wrote. The package carries the SQLCipher C source and decides the OpenSSL version, so an update changes the encryption code. Updates should be a deliberate change with a rebuild and the emulator check below.
- **Licenses.** op-sqlite is MIT. SQLCipher 4.21.0 community (SQLite 3.54.1) is vendored as C source in the npm package (`cpp/sqlcipher/`, BSD-3-Clause, Zetetic LLC) and compiled into `libop-sqlite.so`. SQLCipher needs a crypto library: on Android op-sqlite adds the Maven package `io.github.ronickg:openssl:3.6.2-3` (a prefab AAR of OpenSSL 3.6.2 from the `ronickg/ndkports` fork of Google's ndkports). OpenSSL 3.x is Apache-2.0, and the AAR's `META-INF/LICENSE.txt` is the Apache-2.0 text; only its POM still names the old "Dual OpenSSL and SSLeay" license, copied from the ndkports template. Only `libcrypto.so` ends up in the APK (no `libssl.so`). OpenSSL's libcrypto contains an HTTP client (for OCSP/CMP), but SQLCipher only calls its cipher, HMAC, PBKDF2 and random functions, and the release build has no INTERNET permission. Both are open source and allowed by the project's rules.
- **`scripts/check-deps.js` was not changed** (a separate op-sqlite guard was added in review round 1, see below). It passes (op-sqlite is MIT and has no npm dependencies; its only peer, `@sqlite.org/sqlite-wasm`, is optional and not installed). The guard only sees npm packages, so it cannot see OpenSSL, which comes from Maven. Alternative: teach the guard to read Gradle dependencies. Rejected because `/android` is generated and absent in CI, and the Maven dependency is fixed by the pinned op-sqlite version. It is recorded here and in the README instead.
- **Nothing downloads at runtime and no network code was added.** OpenSSL is fetched by Gradle at build time from Maven Central, like every other Android library. op-sqlite's sync/remote functions (`openSync`, `openRemote`) only exist with the libsql or turso backends, which are off; the release APK still has no network permissions (checked with `aapt`).
- **`src/db/native.ts` is the only file that imports op-sqlite**, and exposes a two-method `NativeConnection` (`execute`, `close`). Tests mock that one module. `native.web.ts` throws if called and exports `isDatabaseAvailable = false` (review round 1), so op-sqlite and its WebAssembly backend stay out of the web bundle.
- **The key is passed as SQLCipher's raw key literal `x'<64 hex>'`** through op-sqlite's `encryptionKey`, which calls `sqlite3_key_v2`. SQLCipher then uses the 32 bytes directly and skips PBKDF2 (256,000 iterations by default). `toSqlCipherRawKey` rejects anything that is not exactly 64 hex characters, and its error never contains the key. An empty key would make SQLCipher open the file unencrypted, so validation happens before the native call. Checked on the emulator: page 1 of the pulled `fitness.db`, decrypted with `openssl enc -aes-256-cbc` using the key bytes directly (no KDF) and the IV from the page's reserved area, gives a valid SQLite header (page size 4096, WAL, 80 reserved bytes), so the key is really used raw.
- **`openDatabase` verifies, in this order** (reordered in review round 1, see below): `PRAGMA busy_timeout = 5000`, `PRAGMA cipher_version` is non-empty (SQLCipher is linked), `SELECT count(*) FROM sqlite_master` (the key works), and `PRAGMA journal_mode = WAL` returns `wal`. Any failure closes the connection and throws `DatabaseOpenError`; there is no unencrypted fallback. A plain SQLite file or a wrong key fails the `sqlite_master` read with "file is not a database".
- **WAL journal mode is set when opening.** It is the usual mode for an app database, and on a new database it writes the first page, so `fitness.db` is never a 0-byte file and the encryption check above reads real encrypted data. Alternative: leave the default rollback journal and wait for the first table (next tickets). Rejected because then the emulator check could not show an encrypted header.
- **`fitness.db` lives in op-sqlite's default folder**, which on Android is the app's private `databases/` folder (`/data/data/com.mvaalten.healthapp/databases/`). No `location` is passed. It is excluded from nothing yet; backup rules are a later ticket.
- **`KeyProvider` interface with one method, `getKey(): Promise<string>`.** The Keystore provider in the next ticket is async, so the interface is async now.
- **The dev provider uses a fixed, labelled dev key**, instead of a random key kept in memory. A key in memory is lost on every reload, after which the existing `fitness.db` can no longer be opened. The key is returned from inside `if (__DEV__)`, which Metro replaces with `false` in release bundles, so the minifier removes the string; the release bundle was checked for it. In a release build `getKey` throws, so Settings shows a storage error instead of using a hard-coded key. `createDevKeyProvider(isDev)` takes the flag as a parameter so tests can check both cases.
- **The Settings placeholder shows one status line**, "Storage: encrypted (SQLCipher <version>)", "Storage: error - <message>", or on web "Storage: not available on web" (review round 1). `checkStorage` opens the database, reads the version and closes it again. `PlaceholderScreen` got an optional `children` prop for this. It is a stopgap to make the PR screenshot prove the feature, not the final Settings design.
- **iOS is not built or checked.** op-sqlite's podspec adds the `OpenSSL-Universal` pod for SQLCipher. The project has no Mac to build on yet.

### Tests (ticket 3)

- **`@/db/native` is mocked with `jest.mock` in every test that imports `database`, `storage-status` or the Settings screen**, because a real op-sqlite import fails under Jest. The tests use a small fake connection (`execute` + `close` mocks) instead of a SQLite stand-in, so they check the order of statements and that `close` runs, not SQL behaviour. Whether SQLCipher really encrypts the file is only checked on the emulator (see above).
- **Key tests run twice**: against `toSqlCipherRawKey` directly and through `openDatabase`, where they also assert the native open is never called and no message contains the key. Failure paths check `message`, `name` and `cause` for the key.
- **`checkStorage` takes the provider, open function and availability flag as parameters**, so its tests need no module mocks. The in-flight promise is module state, so each test gets a fresh module registry (`jest.resetModules`, test review round 1).
- **Settings tests run the real `src/db` layer on a fake native connection** (`settings.test.tsx`) instead of mocking `@/db`, so the screen, hook, `checkStorage` and `formatStorageStatus` are tested together. The web test (`settings.web.test.tsx`) maps `@/db/native` to the real `native.web.ts` with `jest.requireActual`, so it also covers `isDatabaseAvailable = false`. It does not use Jest's web platform; like `app-tabs.web.test.tsx` it picks the `.web` file by hand.
- **`scripts/check-op-sqlite.test.js` uses `node:test` like the other script tests**, with temp dirs from `fs.mkdtempSync` removed in `afterEach`, and `process.execPath` for the CLI runs, so it is cross-platform. It is a `test-op-sqlite` Make target (part of `make test`) and in `npm run check`.
- **Not tested**: `native.ts` itself (it only calls op-sqlite, which needs a device), real SQLCipher encryption, and the `__DEV__ = false` stripping of the dev key in a Metro release bundle (the tests cover `__DEV__ = false` at runtime, including the default argument and `devOnlyKey`'s own guard, but not what Metro strips from the bundle; that was checked by hand on the release build).

### Review round 1 (ticket 3)

- **New guard `scripts/check-op-sqlite.js` (`make op-sqlite`, `npm run check:op-sqlite`, part of `make check` and `npm run check`) (review round 1).** It fails unless package.json `"op-sqlite"` is exactly `{ "sqlcipher": true }`, `@op-engineering/op-sqlite` is an exact version (no `^`/`~` range), and package-lock.json has that same version both in `packages[""].dependencies` and in `packages["node_modules/@op-engineering/op-sqlite"].version`. A missing block fails, because op-sqlite would then build plain, unencrypted SQLite without any error. Any extra key fails too: `libsql` and `turso` switch to prebuilt, network-capable binaries that ship inside the npm package (`android/src/main/jniLibs`, `tursoLibs`), and other keys add native code nobody has reviewed. Alternative: add this to `check-deps.js`. Rejected because that guard is about npm licenses and names, and a small separate script is easier to test. The pure `opSqliteProblems(pkg, lock)` and `main({ root })` are exported for tests, like the release-manifest guard.
- **`PRAGMA busy_timeout = 5000` runs first after open (review round 1)**, so a second connection waits for a lock instead of failing at once with "database is locked".
- **New order: busy_timeout, cipher_version, `sqlite_master` read, then WAL (review round 1).** Before, WAL ran before the key was proven, so a wrong key failed in the journal-mode pragma with a confusing message. Now the first real read of the file is the key check. The WAL result (`rows[0]?.journal_mode`) is compared case-insensitively to `wal` and anything else throws, instead of being ignored.
- **Neutral read-error message (review round 1):** "Could not read fitness.db (wrong key, not encrypted, or locked)." The old text said "wrong key" for every cause. No message contains the key.
- **`checkStorage` shares one in-flight promise between concurrent calls, cleared in a `finally` (review round 1).** Two screens mounting at once (or React strict mode running the effect twice) then open the file once. Clearing it in `finally` means a later call checks again instead of returning a stale result, including after an error.
- **An `unavailable` storage state for web (review round 1).** `native.ts`/`native.web.ts` export `isDatabaseAvailable`, and `checkStorage` returns `unavailable` without opening anything, so web Settings shows "Storage: not available on web" instead of an error. Alternative: check `Platform.OS` in `checkStorage`. Rejected because the platform split already lives in the `native` files and the flag is an easy mock.
- **`src/db/index.ts` no longer exports `isRawKey` and `RAW_KEY_PATTERN` (review round 1).** Callers only need `toSqlCipherRawKey`; tests can import `@/db/key` directly.
- **OpenSSL provenance stated plainly (review round 1):** the AAR is a prebuilt binary from a single maintainer's Maven Central namespace (`io.github.ronickg`, a fork of Google's ndkports), not an official OpenSSL build. Its version is fixed only by the pinned op-sqlite 19.0.8, and Gradle verifies no checksum. Recorded in the README too.
- **Proposed follow-up ticket: Gradle dependency verification** (review round 1). Add `gradle/verification-metadata.xml` with SHA-256 checksums for at least `io.github.ronickg:openssl`, written by a config plugin because `/android` is generated. Not done now: it needs a checksum workflow for every Android dependency and its own review.
- **A plaintext `fitness.db` is rejected, not migrated or deleted (review round 1).** No such file exists on any device yet. What to do with an unreadable database (for example after the Keystore key is lost) is for the Keystore ticket to decide.
- **iOS unverified, one README line (review round 1):** SQLCipher uses the `OpenSSL-Universal` CocoaPod there; nothing has been built on iOS.
- **Not done (review round 1):** op-sqlite leaks the native handle if `sqlite3_key_v2` fails. That path cannot be reached, because the key is always validated first. Tests for `src/db` and a web Settings test go to the test writer.

### Review round 2 (ticket 3)

- **The coordinator fixed the round-2 wording nits directly**, instead of starting another builder round: the web status text in the README and here, `native.web.ts`'s `isDatabaseAvailable`, and a comment in `check-op-sqlite.js`. The comment says op-sqlite's Gradle file also reads `OPSQLite_*` Gradle properties and `rootProject.ext`. Those set SDK and version values, not backends or crypto, so the guard doesn't check them. Both reviewers had no other findings.
- **The coordinator fixed test reviewer C's round-2 nits directly**, instead of running another round. Two sentences in this Tests section were out of date, and the "restores __DEV__ afterwards" test was removed because it only checked its own captured variable. Reviewer D confirmed the two mutations that had slipped through (7b and 15) are now caught.

## Ticket 4: database key in Android Keystore

- **`expo-secure-store` 58.0.4 (MIT) holds the key**, instead of a hand-written Keystore module or a third-party library such as `react-native-keychain`. On Android it generates an AES-256-GCM key inside the Android Keystore (alias `AES/GCM/NoPadding:fitness-db:keystoreUnauthenticated`, `setUserAuthenticationRequired(false)`), encrypts the value with it and keeps only the JSON `{ct, iv, tlen, …}` in `shared_prefs/SecureStore.xml`. The Keystore key cannot be exported, so the database key cannot be decrypted off the device. It is an Expo module (recommended by AGENTS.md), has no npm dependencies and only `androidx.biometric` on the Android side; no Google Play services and no network code. Alternative: a small config-plugin + Kotlin module that wraps the 32 bytes with a Keystore key ourselves. Rejected: more native code to review for the same result. Alternative: `react-native-keychain`. Rejected: not an Expo module, and it brings more options (Facebook Conceal, biometrics) than needed.
- **`expo-crypto` 58.0.9 (MIT) `getRandomBytesAsync(32)` supplies the key**, which on Android calls `java.security.SecureRandom.nextBytes`. Not the synchronous `getRandomBytes`: in `__DEV__` that one falls back to `Math.random` when remote debugging is on (checked in `node_modules/expo-crypto/build/Crypto.js`); the async variant always uses the native generator. Alternative: `crypto.getRandomValues` from the JS global. Rejected: React Native does not provide it without a polyfill, and the polyfills call the same native code. Alternative: let SQLCipher create the key. Rejected: we need the key outside SQLCipher to store it. The byte buffer is zeroed after hex encoding; the hex string itself stays in JS memory until garbage collected, which JS cannot prevent.
- **`expo-file-system` 58.0.18 (MIT) is now a direct dependency**, for a synchronous `new File(...).exists` check of `fitness.db`, `-wal`, `-shm` and `-journal` (the last added in review round 1) in op-sqlite's `ANDROID_DATABASE_PATH`. It was already in the app as a dependency of `expo` (autolinked, 58.0.17 before; `npx expo install` moved it to 58.0.18), so no new native code or permission comes with it. Alternative: open the database to see whether it exists. Rejected: opening creates the file.
- **Licenses**: all three are MIT and `make deps` passes; none matches a banned pattern.
- **One provider for debug and release builds** (`createKeystoreKeyProvider`, the new `defaultKeyProvider`). The ticket 3 dev provider and its fixed key are removed, so a dev build behaves exactly like a release build. Alternative: keep the dev key in debug builds. Rejected: then the key path that ships is never exercised during development.
- **Item name `sqlcipher_key_v1` under `keychainService: "fitness-db"`**, as 64 lowercase hex characters, so `openDatabase` takes it unchanged. The `_v1` leaves room for a key rotation ticket.
- **No user authentication for the key** (`requireAuthentication: false`, no biometric gate). App lock is a later ticket; a biometric-bound key would also be invalidated when the user enrols a new fingerprint, which would lock the database for good. iOS (unbuilt): `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so the Keychain item is not synced or restored to another device. `faceIDPermission: false` in the plugin options, so no Face ID usage string is added.
- **First launch vs existing database.** If the Keystore has no key and none of `fitness.db`, `fitness.db-wal`, `fitness.db-shm`, `fitness.db-journal` exists, a key is generated, stored and read back before it is returned, so the database is never created with a key that cannot be recovered. If the file exists without a key, `DatabaseKeyMissingError` is thrown, nothing is generated or written, and Settings shows the new `key-missing` state (text in review round 1 below). A stored value that is not 64 hex characters, or a Keystore read failure, gives a `DatabaseKeyError` and is never overwritten. Alternative: delete or rename the old file and start fresh. Rejected: the ticket forbids silent data loss, and Delete-all/import are later tickets.
- **Recovery story.** A database without its key cannot be read by anyone, including us; that is the point of the design. Ways to get there: the ticket 3 dev-key database on a development emulator, an `adb restore`/manual copy of app data without the Keystore, or a Keystore reset. Note that `expo-secure-store` itself deletes its SharedPreferences entry and returns `null` when the Keystore key is gone or decryption fails (`BadPaddingException`), so these all end in the key-missing state, not in a new key. Until the delete-all ticket, the only way out on a device is clearing app data (`adb shell pm clear com.mvaalten.healthapp`, or Android Settings → Apps → this app → Storage → Clear storage). On the emulator, the existing dev-key database showed the key-missing state after installing this build, and `pm clear` fixed it.
- **Race safety: one in-flight promise per provider**, cleared in `finally`. Concurrent `getKey()` calls during the first launch share it, so only one key is ever generated. The key is not cached after the promise settles; the next call reads the Keystore again. `checkStorage` keeps its own in-flight promise too. Alternative: cache the key in memory for the app's lifetime. Rejected for now: nothing needs it yet, and the database layer will hold one open connection in a later ticket anyway.
- **Errors never contain the key.** All errors are new `DatabaseKeyError`/`DatabaseKeyMissingError` objects with fixed messages; the native error is attached unchanged as `cause`, so the error's own message and name never contain the key, but a native cause could (a test pins this: a write error whose message quotes the key keeps it in `cause`, not in `message`). Nothing in the app prints `cause`. Nothing logs the key. The `expo-secure-store` exceptions read in review only name the item and service, so this is a theoretical case. Rule for later (final pass, reviewer A's nit, applied by the coordinator as documentation only): a future logger or crash reporter must not serialize `cause` from `DatabaseKeyError`.
- **Backup exclusion now, full rules later.** `expo-secure-store`'s config plugin (made explicit in `app.json` as `configureAndroidBackup: true`) sets `android:fullBackupContent="@xml/secure_store_backup_rules"` (Android ≤ 11) and `android:dataExtractionRules="@xml/secure_store_data_extraction_rules"` (Android 12+). Both include only `sharedpref` and exclude `SecureStore`, for `cloud-backup` and `device-transfer`. Because they use `<include>`, everything outside shared preferences, including `fitness.db`, is excluded too. The Keystore key itself is never in any backup (Keystore keys are not backed up). Left for the dataExtractionRules ticket: an own plugin/XML that excludes all domains explicitly (or `android:allowBackup="false"` plus device-transfer rules), then `configureAndroidBackup: false` so the two don't fight, and an emulator check with `bmgr`. `android:allowBackup` is still `true` (Expo's default).
- **`USE_BIOMETRIC` and `USE_FINGERPRINT` are blocked** with `android.blockedPermissions` in `app.json` (Expo writes `tools:node="remove"` into the main manifest). `expo-secure-store` depends on `androidx.biometric` 1.1.0, whose manifest declares both; the first release build of this ticket listed them. Both are "normal" permissions, but the app does not use biometrics, and the store listing should not suggest it does. The app-lock ticket can unblock them. Alternative: leave them. Rejected: privacy-first app, no unused permissions.
- **Platform split stays in `src/db/native.ts`.** It now also exports `readSecret`, `writeSecret`, `secureRandomBytes` and `databaseFileExists`; `native.web.ts` rejects or returns false, so SecureStore never runs on web and Settings still shows `Storage: not available on web`. The provider takes these as an injectable `KeyStoreBackend`, so its tests need no module mocks.

### Review round 1 (ticket 4)

- **Plain key-missing text (review round 1).** The first wording ("Storage: locked - …") suggested the user could unlock it. Now: `Storage: key missing - the database exists, but its key is not on this device, so it can't be opened. The file was left unchanged. To start over, clear the app's storage in Android Settings (Apps → this app → Storage → Clear storage). This deletes all data.` User-facing text no longer names `fitness.db`. Alternative: a button that clears the data. Rejected: delete-all is its own ticket.
- **`fitness.db-journal` also counts as an existing database (review round 1)**, next to `-wal` and `-shm`: a leftover rollback journal means a database was there.
- **A 0-byte `fitness.db` with no key stays "key missing" on purpose (review round 1).** Treating it as absent would mean deciding by file size that it holds no data, then creating a key for a file we did not create. Risky for little gain; clearing storage gets out of it.
- **iOS: Keychain items survive an uninstall (review round 1).** After a reinstall the old key is still found while the database is gone, so a new database is created with the old key. Harmless here; left for the iOS ticket.
- **The dataExtractionRules ticket must verify the exclusion with a real `bmgr` backup (review round 1)**, with a local backup transport on the emulator, and check that neither `SecureStore.xml` nor `fitness.db` ends up in it. This ticket only checked the manifest and the XML rules.
- **Emulator re-check (review round 1):** `pm clear`, launch (encrypted, `fitness.db` and `SecureStore.xml` created), force-stop, `run-as … rm shared_prefs/SecureStore.xml` (key gone, database kept), relaunch: Settings shows the new key-missing text and no new key is written. `pm clear` again, relaunch: encrypted.
- **`isRawKey` accepts uppercase hex (review round 1).** The provider always writes lowercase, so this only matters if a future key-rotation ticket stores keys another way. Left as is.

### Tests (ticket 4)

- `db-key-provider.test.ts` was rewritten for the Keystore provider with an in-memory fake backend: first launch, hex encoding, buffer zeroing, wrong byte count, read-back failure, stored key reused, a restart (new provider, same store) gets the same key, malformed stored value not replaced, read/write/exists failures, database-without-key, concurrent first-launch calls generate once, retry after failure, and no error text contains the key. The ticket 3 dev-key tests were removed with the dev provider.
- `settings.test.tsx` now runs the real provider on fake native functions (in-memory secure store, fixed random bytes) and adds the key-missing state and a Keystore read error. `db-storage-status.test.ts` adds the `key-missing` state and its text.
- Test-writer pass, `db-key-provider.test.ts` (30 tests) additions: leading zeros kept (`00 00 0f`), random bytes requested once with 32, one write under `sqlcipher_key_v1`, read-back (two reads); stored values too short, too long, non-hex and empty give `DatabaseKeyError` with no write, no generation and no stored value in the error; read-back differing, read-back throwing, RNG throwing, RNG returning 0/31/33/64 bytes: all `DatabaseKeyError`, nothing leaks; a throwing first read never reaches the exists check or the RNG; retry after a failed write; concurrent failing calls all reject, then a later call retries.
- `db-native.test.ts` (8 tests) runs the real `native.ts` against mocks of op-sqlite, expo-file-system, expo-secure-store, expo-crypto and react-native: `databaseFileExists` checks `fitness.db`, `-wal`, `-shm`, `-journal` in the op-sqlite folder (Android path, iOS path on iOS), true if any one exists; `readSecret`/`writeSecret` pass `keychainService: 'fitness-db'`, `requireAuthentication: false`, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; `secureRandomBytes` uses `getRandomBytesAsync`.
- `db-native-web.test.ts` (3 tests): web stubs reject or return false, `isDatabaseAvailable` is false. `settings.web.test.tsx` (1 test) still shows `Storage: not available on web`. `db-storage-status.test.ts` (14 tests) now also covers a `DatabaseKeyError` giving the `error` state.
- **Test review round 1 (ticket 4).** `db-key-provider.test.ts` was reorganised into themed describes (47 tests with `db-key.test.ts`; duplicates merged, sync and async exists check via `it.each`); leak checks now search for the actual hex instead of `'77'`; added `error.cause` identity checks for read, exists (sync throw and rejection), RNG and read-back, non-`Uint8Array` RNG results (null, plain array), a no-cache test (two sequential calls both read), and a write error that quotes the key (kept only in `cause`; the decisions text above was corrected, no code change). `db-native.test.ts` has a mutable op-sqlite folder (with and without trailing slash give the same base, empty or undefined throws `The database folder is unknown.`, and the provider turns that into `DatabaseKeyError` with no key generated) and a check that `native.web.ts` exports the same names as `native.ts`. `settings.test.tsx` checks the stored key equals the key written and that a restart does not write again; the key-missing text is asserted in full only in `db-storage-status.test.ts` (Settings uses a regex plus "Clear storage" and "deletes all data"). Not done: `resetModules` between Settings tests, since a second React copy breaks RNTL; the in-flight promise is cleared in `finally` and every test waits until the check settles.
- Not tested in Jest: the real SecureStore/Keystore encryption and the real file system (mocked); checked on the emulator instead, see below.

### Emulator check (ticket 4)

- Installed over the ticket 3 build without clearing data: `databases/fitness.db` (dev key) and no `SecureStore.xml`. Settings showed the key-missing line (first wording); the file kept its size and time, and no key was created.
- `adb shell pm clear com.mvaalten.healthapp`, relaunch: Settings shows `Storage: encrypted (SQLCipher 4.21.0 community)`. `shared_prefs/SecureStore.xml` has one entry, `fitness-db-sqlcipher_key_v1`, whose value is `{"ct": <108 Base64 characters = 80 bytes: 64 bytes of ciphertext + 16-byte GCM tag>, "iv": <12 bytes>, "tlen": 128, "scheme": "aes", "keystoreAlias": "fitness-db", "requireAuthentication": false, …}`. A search of every file in the app's data folder for 64 hex characters found only the Metro dev bundle (static Base64 runs of `AAAA…`), so the hex key is stored nowhere in plain form. `fitness.db` does not start with `SQLite format 3`.
- `am force-stop` and relaunch: still encrypted, and `SecureStore.xml` has the same MD5, so the same key was read back and no new one generated. Logcat had no SecureStore lines.
- Merged manifest (debug and release APK): `android:allowBackup="true"`, `android:fullBackupContent="@xml/secure_store_backup_rules"`, `android:dataExtractionRules="@xml/secure_store_data_extraction_rules"`; both XML files are in the APK with the include/exclude rules above. Not checked: an actual `bmgr` backup run (it needs a backup transport switched on in the emulator). That the `path="SecureStore"` exclude matches `SecureStore.xml` relies on Android's documented handling of `sharedpref` paths (it adds `.xml`), not on an observed backup.
- The release APK, installed over the debug build (same signing key, data kept), shows `Storage: encrypted (SQLCipher 4.21.0 community)`: release builds read the same Keystore key, no dev key involved.
- Release APK, `aapt dump permissions`: no INTERNET or other network permission. Remaining: `READ_EXTERNAL_STORAGE`/`WRITE_EXTERNAL_STORAGE` (maxSdk 32), `SYSTEM_ALERT_WINDOW`, `VIBRATE` (all from the Expo template's main manifest, unchanged) and the app's own `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. `USE_BIOMETRIC`/`USE_FINGERPRINT` appeared in the first release build and are now blocked (see above). No dangerous permission was added.

## Fix: release crash on startup (op-sqlite worker thread)

### Cause

- **Symptom.** The release APK aborted about 1 s after most cold starts with `[op-sqlite] WorkerThread::shutdown() called from its own thread: Resource deadlock would occur` and `Fatal signal 6 (SIGABRT) … (mqt_v_js)`. Only the first launch on fresh data survived. The debug build did not crash.
- **Evidence: the tombstone, not only the source.** `adb root` plus `/data/tombstones/tombstone_0[1-6]` all show the same backtrace. We symbolized it with the unstripped `libop-sqlite.so` from `android/app/build/intermediates/merged_native_libs/release/`, and it reads: `std::terminate` ← `WorkerThread::~WorkerThread()` (OPWorkerThread.cpp:15) ← `~shared_ptr<WorkerThread>` ← `promisify(...)::$_0::~$_0()` (OPUtils.cpp:433, the Promise executor host function that captures `worker_thread`) ← `std::function::destroy_deallocate` ← four `libhermesvm.so` frames ← `__pthread_start`.
- **The crashing thread is not the worker thread.** Its start routine is in `libhermesvm.so`, so Hermes created it. It is named `mqt_v_js` because threads inherit the name of the thread that spawns them, here the JS thread. Hermes finalizes the executor host function there and drops the last `shared_ptr<WorkerThread>`.
- **The suspected cause was only partly right.** A `promisify` task does not hold a `shared_ptr` to the worker: its lambda captures `this` raw, as the comment in `OPWorkerThread.hpp` says. Also, `close()` already calls `worker_thread->shutdown()` on the JS thread (OPDatabase.cpp:366), and that drains the queue and joins the worker. So the timing of `close()` relative to the last `execute` does not matter.
- **What does matter is that `shutdown()` checks the thread id before `call_once`** (OPWorkerThread.cpp:18-23). After `close()` has joined the worker, `thread_id` still holds the dead thread's id.
  - On bionic, `std::thread::id` is the `pthread_t`. That is the address of `pthread_internal_t` inside the thread's mmap'd stack/TLS block, and the join frees that block. A thread that Hermes starts after the join can therefore get the same `pthread_t`.
  - When Hermes finalizes the last executor, or the `OPDatabase` NativeState, on that thread, `~WorkerThread` → `shutdown()` sees a matching id and throws, even though shutdown already ran. The destructor is `noexcept`, so the result is `std::terminate`.
  - The id reuse is an inference: the tombstone cannot show the old worker's `pthread_t`. It is the only way the check can match on a thread that Hermes created.
- **Not explained:** why the first launch on fresh data and the debug build survive. Most likely the thread and GC timing differs (key generation, the dev bundle, Hermes debug settings). Not investigated further.

### Decision

- **One shared connection per app run** (`src/db/connection.ts`, `getDatabase(provider, open)`). This was already a planned follow-up in ticket 4.
  - The first call gets the key and runs `openDatabase` with all its checks. Every concurrent or later call gets the same promise, and the connection is never closed.
  - If the key or the open fails, the promise rejects for everyone sharing it and is cleared, so the next call tries again. Key-missing therefore stays key-missing until the data is cleared.
  - `checkStorage` uses `getDatabase` and does not close. `closeDatabase` was removed: the app has no caller, and a closed shared connection would break every later caller.
  - A connection that stays referenced keeps its worker thread alive. Live threads never share an id, so no destructor can match it.
- **Every remaining close keeps the op-sqlite object reachable** (`native.ts`, `closedConnections`).
  - The only close left is `safeClose` on `openDatabase`'s failure path. `NativeConnection.close` first pushes the op-sqlite `DB` object onto a module-level array, then calls `db.close()`.
  - The `DB` object returned by `open()` keeps the native object, and with it its NativeState, reachable (read from source). Precisely:
    - Only the JS closures over `db` inside `enhanceDB` in `src/functions.ts` (`closeAsync`, `executeBatch`, `transaction`, …) do this.
    - The methods copied over from the native object (`execute`, `close`, …) are `HFN(this)` host functions that hold only a raw `OPDatabase*`, so they keep nothing alive.
    - A future op-sqlite refactor that drops these closures would silently bring the crash back. Re-run `make release-smoke` on every op-sqlite upgrade.
  - `OPDatabase::worker_thread` is therefore never released, so `~WorkerThread` never runs during the process. Executors that are finalized only decrement the refcount.
  - `~OPDatabase` is never reached either. If it were, `invalidate()` would return early, because `close()` sets `invalidated` (OPDatabase.cpp:353-354 and 885-888, read from source). Only the member destructors would then run, which includes the `shared_ptr<WorkerThread>`.
  - Leak size: one `OPDatabase` plus one joined `WorkerThread` object per failed open attempt, until the process ends. No OS thread is left (it was joined), and no file handle (`opsqlite_close` ran in `close()`).
- **The suggestion "close only after the worker drained (awaited execute + `setTimeout 0`)" was not used.** It would not help: `close()` already drains and joins. The crash happens later, when Hermes destroys the `WorkerThread`, on a thread we do not control.
- **Kept from tickets 3 and 4:**
  - the open order (busy_timeout, cipher_version, `sqlite_master`, WAL) and every check, unchanged in `openDatabase`;
  - closing the connection and throwing `DatabaseOpenError` on any failed check;
  - no plaintext fallback;
  - the neutral error messages, with no key in any message;
  - the key-missing state, which opens nothing;
  - `unavailable` on web, which `checkStorage` returns before `getDatabase` is called.
- **`forgetDatabaseForTests()`** in `connection.ts` simulates an app restart in `settings.test.tsx`. It is not exported from `@/db`, and it keeps the forgotten connection referenced too. We tried a full `jest.resetModules()` per test instead, but `@testing-library/react-native` registers hooks when it is imported, so it cannot be required inside a test.

### Tests

- **`src/__tests__/db-connection.test.ts`** covers `getDatabase`:
  - concurrent calls share one in-flight open (one key lookup, one `open`, the same object);
  - a failed open, or a failed key lookup, rejects every sharing caller and clears the state, so the next call retries from the start and can succeed;
  - key-missing opens nothing and asks again on the next call;
  - after success, later calls reuse the connection and never call `open` or the provider, even with a different provider or `open` argument (documented behaviour);
  - `forgetDatabaseForTests` makes the next call open again, and the forgotten connection stays referenced (checked with a `WeakRef` and a forced GC). A control case, "a connection that was never shared is collected", shows that check can fail. Calling it with nothing shared does nothing and does not throw;
  - a failed key lookup with two concurrent callers rejects both with the same error (one key lookup, no `open`), and the next call retries;
  - the `shared === attempt` guard: call, forget while that open is pending, call again, then let the first attempt reject. The newer attempt stays shared and no third open happens;
  - `close` is never called on the shared connection, through reuse, concurrency, failure or forgetting.
- **`closedConnections` in `native.ts`** is checked through behaviour, so no test-only accessor was added. In `db-native.test.ts`, with op-sqlite mocked, a `WeakRef` to the op-sqlite object must survive a forced GC after `close()`, also when `db.close()` throws (the error is rethrown). A control case shows that an object that is never closed is collected, so the check can fail. A further test checks that `openNativeConnection().execute` returns only `{ rows }` and passes the SQL and params through.
- **GC helper `src/__tests__/helpers/gc.ts`** (used by `db-connection.test.ts` and `db-native.test.ts`; Jest ignores it because `testMatch` is `src/**/*.test.ts?(x)`). `collectGarbage()` turns on `gc()` through `v8.setFlagsFromString('--expose-gc')` and `vm.runInNewContext('gc')`, so Jest needs no flag, and runs three full GCs with a macrotask (`setTimeout 0`) between them so `WeakRef` targets can be released.
- **`src/__tests__/db-barrel.test.ts`** asserts that `@/db` does not export `openDatabase`, `forgetDatabaseForTests` or `closeDatabase`, and still exports `getDatabase`.

### Release smoke check

- **`scripts/release-smoke.js` (`make release-smoke`).** It finds the SDK through the helpers that `scripts/android.js` now exports (`findSdk`, `tools`, `sdkEnv`, `runningEmulator`), takes the package id from `app.json` and the launcher activity from `cmd package resolve-activity`. It runs two rounds:
  - **fresh:** `adb uninstall`, then `install`, then N launches;
  - **existing:** `install -r` over that data, then N more launches.
- **Before each launch** it runs `am force-stop` and `logcat -c`, then `am start -W`.
- **A launch fails** if after `--wait` seconds (default 6) the pid is gone or has changed, or if logcat (main, system, crash) has a fatal line for the app's pid or package.
- **Not in `make check` or CI**, because it needs an emulator. It deletes the app's data on the emulator.
- **Synchronous waits use `Atomics.wait`**, so no shell `sleep` is needed and it runs on Windows.

### Results (emulator `fitness_api36`, Android 16 x86_64)

- **Before the fix**, with the release build of this branch: `make release-smoke` (10 + 10 launches) gave **1/20 passed**. Only "fresh #1 (no data)" survived; all 19 others hit the SIGABRT above.
- **After the fix**, release rebuilt with `npx expo prebuild --platform android --no-install` (no tracked changes) and `./gradlew assembleRelease`:
  - `make release-smoke LAUNCHES=20` gave **40/40 passed** (20 fresh, the first of them with no data, then 20 over existing data).
  - Settings in the release build showed `Storage: encrypted (SQLCipher 4.21.0 community)` and the app was still alive 15 s later.
  - Key-missing in release: we removed `shared_prefs/SecureStore.xml` as root, because a release build has no `run-as`, and kept `fitness.db`. Settings showed the key-missing text, no new key was written, the database files were unchanged, and there was no crash.
- **Debug build** (Metro and `adb reverse`): fresh data gave encrypted, relaunching with existing data gave encrypted, and after `run-as … rm shared_prefs/SecureStore.xml` Settings showed key-missing. No fatal lines in logcat.

### Alternatives

- **Patch op-sqlite** (`patch-package`), so that `shutdown()` returns early once it has joined and `~WorkerThread` never throws. Rejected for now: op-sqlite is pinned and guarded on purpose, the repo has no patch setup, and the JS workaround is enough while the app keeps one connection. An upstream report is drafted instead.
- **Never close, even on a failed open, and keep the failed connection open.** Rejected: it keeps a handle (and possibly a lock) on `fitness.db` that a retry would compete with. Closing and keeping the object referenced releases the SQLite handle and still never destroys the `WorkerThread`.
- **Downgrade op-sqlite.** Rejected: it changes the SQLCipher/OpenSSL code (ticket 3 pinning rule), and we did not check that older versions are free of the problem.

### Limits

- The workaround depends on op-sqlite 19.0.8 internals: `close()` joins the worker, and the `enhanceDB` closures keep the native object reachable (see above). Re-check both, and run `make release-smoke`, on every op-sqlite upgrade.
- **JS runtime teardown** (a dev reload, or anything else that destroys the JS context):
  - The healthy shared connection is closed cleanly. The runtime destroys its NativeState, and `~OPDatabase` → `invalidate()` interrupts, drains and joins the still-live worker before closing the handle (OPSqlite.cpp:29-39, OPDatabase.cpp:885-918, read from source).
  - The leaked failed-open objects are destroyed at teardown too, and their `~WorkerThread` runs the id check against a dead worker. That is only safe if it runs on a thread created before the worker, which is expected to be the JS thread that tears down the runtime. This is unverified.
  - A release build has no reloads, so this only matters in development.
- Never let a `DB` object from op-sqlite become unreachable, closed or not. That rule now applies to any future code that opens a second database (for example import or export).

### Review round 1 (crash fix)

- **Failed-open path checked on the emulator.** This path is where `closedConnections` matters.
  - Setup: we launched the release build once to create the key and database. Then, as root, we replaced `fitness.db` with a plaintext SQLite file (owner, mode and SELinux label restored with `restorecon`), deleted `-wal` and `-shm`, and kept `SecureStore.xml`.
  - 10 release launches. Each one opened Settings, which showed `Storage: error - Could not read fitness.db (wrong key, not encrypted, or locked).` The process stayed alive, and logcat had no `Fatal signal`/`SIGABRT`/`FATAL EXCEPTION`/uncaught-exception line.
  - The plaintext file was left unchanged and no new key was written. We ran `adb unroot` afterwards.
- **`release-smoke.js` hardened:**
  - It prints `WARNING: uninstalling <pkg> on <serial>: ALL app data (database, key) will be deleted` before the uninstall, and `--keep-data` skips the fresh round.
  - The pid in a log line must match exactly: the threadtime pid column, or the libc `pid N (` form as a whole word. pid 123 no longer matches 1234.
  - After `am start -W` it waits about 2 s for the process ("process not found after start").
  - It checks that `dumpsys activity activities` shows one of the app's activities resumed or focused ("app not in the foreground").
  - Missing prerequisites (APK, SDK, adb, emulator, app.json, bad arguments) all exit 2, and adb is checked before the emulator lookup. A failed launch exits 1, and an adb spawn error (`r.error`, for example ENOENT) is reported.
  - Known limit: a launch stuck on the splash screen, or an ANR dialog that has not appeared yet, still passes.
- **Tests:** `parseArgs` returns `{ error }` instead of exiting. `scripts/release-smoke.test.js` (`node:test`, 20 tests) covers `crashLines` (SIGABRT, FATAL EXCEPTION by pid, uncaught C++ exception, debuggerd by package, other apps ignored, pid prefix, CRLF), `inForeground` and `parseArgs`. It runs as `make test-release-smoke` and `npm run test:release-smoke`, and is part of `make test`/`make check` and `npm run check`.
- **`openDatabase` is no longer exported from `@/db`**, so app code has to go through `getDatabase`. Tests import it from `@/db/database`.

## Ticket: platform interface skeleton

Typed interfaces for the device capabilities in `src/platform/`, so feature code never imports Expo or
native modules directly (see README, "Platform interface"). No new dependencies; the app lock, GPS and
scanner tickets fill in the implementations.

### Design

- **Three files per capability**: the interface (`secret-store.ts`, `files.ts`, `biometrics.ts`,
  `location.ts`, `camera.ts`, no native imports), the Android implementation (`*.device.ts`) and the web
  stub (`*.device.web.ts`), plus `common.ts` (errors, shared types) and `index.ts`. The ticket asked for
  "one file per capability plus an index"; the interface is that one file, and keeping the
  implementations separate lets each later ticket change only its own files. Same base-file/`.web.ts`
  split as `src/db/native.ts`, so Metro picks the web file for the web bundle and Jest (native) the
  device file. Alternative: `.android.ts`/`.ios.ts` files. Rejected: there is no iOS build yet and Jest
  runs with the iOS platform, so an `.android.ts` file would not even be loaded in tests.
- **Every capability object has `support`** (`available`, `not-implemented`, `unavailable`), so a screen can
  hide a button without calling and catching. All methods return promises, also the stubs: a
  not-implemented method returns a promise rejected with `NotImplementedError` ("throws" in an `async`
  sense), a web method one rejected with `PlatformUnavailableError`. Both carry `capability` and `method`.
  They are different classes on purpose: "not built yet" is a bug to fix before release, "no such thing on
  web" is permanent.
- **Secret store is a factory with a namespace** (`createSecretStore({ service })`), with `getItem`,
  `setItem` and `deleteItem`. `deleteItem` is new; the delete-all ticket needs it to wipe the key. The
  Android options are exactly ticket 4's (`requireAuthentication: false`,
  `WHEN_UNLOCKED_THIS_DEVICE_ONLY`), now per service instead of hard-coded in `native.ts`.
- **Files take relative paths only**, under `Paths.document`; absolute paths, URIs, `..`, `.`, empty segments,
  backslashes and NUL are rejected with `InvalidPathError` before any native call. Temp files go to
  `Paths.cache/tmp/` (one folder, so `deleteAllTempFiles` can clear leftovers after a crash) and get
  a time + counter name; the folder is private, so the name need not be unguessable. Missing parent
  folders are created on write. `delete` of a missing file resolves. The picker and share sheet are left
  to the import/export tickets.
- **The GPS interface type is `GpsLocation`, not `Location` (review round 2)**, so importing it does not
  shadow the DOM global `Location` (`window.location`), which TypeScript sees through the DOM lib.
  Renamed now while nothing uses it. The capability name and the instance stay `location`.
- **`CapabilityName` values map to the interface files**: `secretStore` is `secret-store.ts`, the others
  have the same name as their file.
- **Camera covers what needs no view**: permission, `capturePhoto` (into a temp file) and
  `decodeBarcodes(imageUri)`. The live preview will be a React component added by the scanner ticket.
- **Location** (type `GpsLocation`) has permission, one fix and `watchFixes({ intervalMs })` returning a `Subscription`; background
  permission and the foreground service are the GPS tickets' job.

### Keystore refactor

- `src/db/native.ts` no longer imports `expo-secure-store`: `readSecret`/`writeSecret` call
  `createSecretStore({ service: 'fitness-db' })` from `@/platform/secret-store.device` (review round 1: not the
  `@/platform` index, so the db boundary does not load every device module). Same function names, same options,
  same item name, so the Keystore alias (`AES/GCM/NoPadding:fitness-db:keystoreUnauthenticated`) and
  `SecureStore.xml` entry are unchanged and existing installs keep their key. The existing
  `db-native.test.ts` checks of the SecureStore call options pass unchanged.
- `src/db/key-provider.ts` types its backend's `read`/`write` as `SecretStore['getItem']`/`['setItem']`
  and still gets them through `native.ts`, so all tests that mock `@/db/native` keep working. It
  never imported expo-secure-store itself. `connection.ts` and `database.ts` are untouched.
- `expo-crypto` (random bytes) and the op-sqlite folder check (`expo-file-system`) stay in `native.ts`:
  they are database-specific, the file check looks in op-sqlite's `databases/` folder rather than private
  storage, and moving them would change tested code for no gain. `native.web.ts` is unchanged.

### Guard

- `eslint.config.js` adds `no-restricted-imports` (error) for `expo-secure-store`, `expo-file-system`,
  `expo-crypto`, `expo-location`, `expo-camera`, `expo-local-authentication` and
  `@op-engineering/op-sqlite`, plus their subpaths (`expo-file-system/legacy`), for every file except
  `src/platform/**`, `src/db/native.ts` and `src/db/native.web.ts`. The exact two files instead of a
  `native*.ts` glob, so a new `native-helpers.ts` cannot slip through. `make lint` (`npx expo lint`, part
  of `make check`) runs it on `src/`. `import type` is also caught, on purpose.
- Tests are not exempt: `db-native.test.ts` now gets its mocks with `jest.requireMock(...)` instead of
  importing the modules. Alternative: exempt `src/__tests__/`. Rejected: then a test could hide a real
  import path, and `requireMock` is the same thing with one line more.
- **`require()` and `import()` are caught too (review round 1)**: `no-restricted-syntax` with two esquery
  selectors (`CallExpression[callee.name='require']` and `ImportExpression`) whose module literal matches
  the same list, with the same allowed files. `no-restricted-imports` only sees import/export declarations,
  and `@typescript-eslint/no-require-imports` can be disabled per line (the tests do that). The regex
  spells `/` as `\x2F`, because an esquery regex cannot contain a slash.
- **Template literals are caught too (review round 2)**: two more selectors match a `TemplateLiteral`
  argument of `require` or `import()` whose first quasi (the text before the first `${...}`) matches the
  list, so `` require(`expo-camera`) `` and `` import(`expo-file-system/${x}`) `` fail. Still not caught
  (review round 3): a computed name (`require(name)`); a template whose fixed text starts with only part
  of a name (`` `expo-${x}` ``) or with an expression (`` `${prefix}expo-camera` ``); a `+` concatenation
  (`require('expo-' + 'camera')`); and a TypeScript cast around the name
  (`` require(`expo-camera` as any) ``), because the argument is then not a literal. All of these would be
  deliberate evasion, left to review. One false positive: `` `expo-camera${x}` `` is flagged, because its
  first quasi is exactly `expo-camera`, although it could name another package such as
  `expo-camera-like`.
- **`jest.requireActual(...)` bypasses the guard (review round 2).** It is not an import declaration and its
  callee is a member expression, so neither rule sees it, yet it loads the real module, exactly like an
  import. `jest.requireMock` is different: it returns the mock (or Jest's automock), never the real
  module. A real import of a device module through `requireActual`, in feature or test code, is a review
  finding. Not blocked by a rule: tests legitimately use `jest.requireActual('@/db/native.web')` and similar for non-device
  modules, and a selector for the device list only would be easy to add later if it is ever abused.
- **Merge order (review round 1): this ticket merges first.** The other branches developed in parallel must
  fix the following when they rebase on it, or `make lint` fails (compared against 2b9975b, review round 2):
  - `feat/migrations`: `db-native.test.ts` imports `expo-crypto`, `expo-secure-store` and op-sqlite's
    `open`; all three go to `jest.requireMock`.
  - `feat/gtin14`, `feat/data-extraction-rules`, `feat/privacy-hardening`: only the `db-native.test.ts`
    imports (`expo-crypto`, `expo-secure-store`) go to `jest.requireMock`.
  - `feat/app-lock`: `src/lock/native.ts` imports `expo-crypto`, `expo-local-authentication` and
    `expo-secure-store`; these move behind `src/platform/` (`biometrics.device.ts`, a secret store from
    `createSecretStore`, and random bytes in the platform layer), plus the `db-native.test.ts` imports of
    `expo-crypto` and `expo-secure-store` (to `jest.requireMock`).
  - `feat/encrypted-export`: `src/backup/native.ts` imports `expo-crypto` and `expo-file-system`; file
    access moves behind `src/platform/files`, random bytes behind the platform layer, plus the
    `db-native.test.ts` imports of `expo-crypto` and `expo-secure-store` (to `jest.requireMock`).
  - `feat/weight-units`: `src/units/preference-file.ts` imports `expo-file-system`; it moves to `files`
    from `@/platform`.
  - Every branch touches `src/db/native.ts` and `db-native.test.ts`, so expect textual conflicts there.
  - None of the `src/*/native.ts` files of other branches is in the allowed list: only `src/db/native.ts`
    and `native.web.ts` are.
- `scripts/platform-import-guard.test.js` (`make test-platform-guard`, in `make test`/`make check` and
  `npm run check`) runs the real config on snippets: every module is forbidden in `src/app`, `src/db`,
  `src/__tests__` and look-alike folders, subpaths and type imports are caught, the boundary files are
  allowed. It is a `node --test` file, not Jest: ESLint 9 loads its config with a dynamic `import()`, which
  Jest's module system rejects.

### Planned libraries (a plan, not a decision)

Criteria: open source, no Google Play services, no network. Each later ticket decides and checks with
`make deps` and the merged manifest.

- **Secret store: `expo-secure-store`** (MIT). Already decided in ticket 4.
- **Files: `expo-file-system`** (MIT). Already a dependency; its download/upload functions are never used.
- **Biometrics: `expo-local-authentication`** (MIT), which uses AndroidX `BiometricPrompt`
  (`androidx.biometric`, Apache-2.0, already in the app through expo-secure-store). No Play services, no
  network. The app lock ticket must unblock `USE_BIOMETRIC` in `app.json` (`blockedPermissions`, ticket 4),
  and keep the database key independent of biometrics (a new fingerprint must not lock the database).
- **GPS: a small local Expo module on `android.location.LocationManager` (`GPS_PROVIDER`)** plus a
  foreground service. Not `expo-location`: on Android it uses the Fused Location Provider from
  `play-services-location` (closed source, needs Play services; the `play-services` pattern in
  `make deps` would also flag it if it were an npm package, but it is a Gradle dependency, so the GPS ticket
  must check the merged Gradle dependencies itself). To evaluate as well: `@react-native-community/geolocation`
  (MIT) with `locationProvider: 'android'`, if its Gradle build has no Play services dependency. Not
  verified in this ticket.
- **Camera / barcode: a local Expo module on CameraX (`androidx.camera`, Apache-2.0) with `zxing-cpp`
  (Apache-2.0)**, as the ticket list says. Not `expo-camera` or VisionCamera for scanning: on Android both
  decode barcodes with Google ML Kit, which is closed source. OCR (Tesseract) is chosen in its own ticket.
- `expo-location`, `expo-camera` and `expo-local-authentication` are in the guard list anyway, so whichever
  library is added later, it stays behind `src/platform/`.

### Tests

- `platform-secret-store.test.ts`: the Android store calls `getItemAsync`/`setItemAsync`/`deleteItemAsync`
  with the service as `keychainService`, no authentication and `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; two
  services stay apart; native rejections pass through; the web stub rejects every method with
  `PlatformUnavailableError` and never calls SecureStore.
- `platform-files.test.ts`: an in-memory fake of `File`/`Directory`/`Paths`. Writes go under
  `Paths.document` after creating parent folders; read/exists/delete; delete of a missing file is a no-op;
  11 bad paths are rejected for all six path methods before any `File` is constructed; temp files in
  `cache/tmp` with their extension and unique names, single and bulk delete (private files kept), bad
  extensions; the web stub rejects all eight methods.
- `scripts/platform-import-guard.test.js` (47 tests): import declarations, `require()` and `import()` of
  every module, subpaths, look-alike names and `jest.requireMock` allowed, boundary files allowed.
- `platform-capabilities.test.ts`: biometrics, location and camera report `not-implemented`, every method
  returns a promise rejected with `NotImplementedError` naming capability and method; the web stubs reject
  with `PlatformUnavailableError`; device and web files export the same names and methods (all five
  capabilities); `@/platform` exports the device implementations.
- Existing tests: unchanged and green; in `db-native.test.ts` two imports replaced by `jest.requireMock`.
  After the rebase on the crash-fix branch (`fix/release-db-crash`, a5d3383) its new import of op-sqlite's
  `open` in that file was replaced the same way.

### Emulator check

Emulator `fitness_api36` (Android 16, x86_64), APKs built from this branch after review round 1
(`-PreactNativeArchitectures=x86_64`).

- Debug build: `pm clear`, launch: Settings shows `Storage: encrypted (SQLCipher 4.21.0 community)`;
  `databases/fitness.db` and `shared_prefs/SecureStore.xml` were created. `am force-stop`, relaunch: still
  encrypted, and `SecureStore.xml` has the same MD5, so the key written through the platform secret store
  was read back, not regenerated. The first 16 bytes of `fitness.db` are not `SQLite format 3`. No
  `FATAL EXCEPTION`, `SIGABRT`, `NotImplementedError` or `PlatformUnavailableError` in logcat.
- Release build: `make release-smoke` passed, 20/20 launches (10 fresh, 10 over existing data).
- Upgrade path (review round 2): release APK of 2b9975b installed fresh and launched (`Storage: encrypted`),
  then the release APK of this branch installed over it with `adb install -r` and launched twice: both show
  `Storage: encrypted (SQLCipher 4.21.0 community)`, no crash in logcat. The `SecureStore.xml` MD5 could
  not be compared: release builds are not debuggable, so `run-as` is refused, and `adb root` was not used
  on the shared emulator. The result still shows the key was kept: `fitness.db` already existed, so the
  provider can not create a new key (it would report `key missing`), and only the old key opens the
  file. Both builds use the same service (`fitness-db`), options and item name, so the same Keystore alias.
- Web build: not exported in this ticket (checked by import graph only): every `*.device.ts` has a
  `*.device.web.ts` with the same exports (tested), and `native.web.ts` imports no device module.

## Ticket: migration system

### Design

- **The schema version is `PRAGMA user_version`**, which is 0 for a new file. Migrations live in `src/db/migrations/` as an ordered list of `{ version, name, up(tx) }`. `index.ts` lists them, with one file per migration (`NNNN-<name>.ts`). Versions must be 1, 2, 3, … in order. `validateMigrations` checks that, plus unique snake_case names and an `up` function, before anything is read, and a Jest test checks the shipped list. Alternative: a `schema_migrations` table. Rejected: `user_version` is the 4-byte header field at offset 60 (SQLite "Database File Format" §1.3.14 "User version number"), needs no table, and changes in the same transaction as the migration, so there is one source of truth.
- **Migration 1 creates `app_meta(key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT`**, a small key/value table for app-level facts, so the mechanism runs a real statement from the first install. Domain tables come in later tickets. `STRICT` (SQLite 3.37+, we ship 3.54.1) makes a type mistake an error instead of silent coercion.
- **Migrations run as the last step of `openDatabase`**, after busy_timeout, cipher_version, the `sqlite_master` read and WAL. A migration therefore never runs on a file that has not been proven to be encrypted with this key, and `getDatabase` only hands out the shared connection once the schema is current. On any failure `openDatabase` closes the connection (kept referenced, see "Fix: release crash") and throws; the next `getDatabase` call tries again. Alternative: run `migrate` in `connection.ts` after `open`. Rejected: `openDatabase` already owns "close on failure", and this way every caller of `open` gets a migrated database.
- **The new errors are subclasses of `DatabaseOpenError`**: `DatabaseTooNewError` (with `foundVersion` and `supportedVersion`) and `DatabaseMigrationError`. All three now live in `src/db/errors.ts`, so `database.ts` and `migrate.ts` don't import each other; `database.ts` re-exports them. `openDatabase` passes them through unchanged instead of wrapping them in "Could not verify encryption". Messages are fixed text plus version numbers and migration names. The key is never in them, and the native error stays in `cause`, as in ticket 4.
- **A version newer than the app knows is refused.** If `user_version` is above the last migration's version, `DatabaseTooNewError` is thrown before anything is written or copied. There are no down-migrations, and the app never lowers `user_version`. A `user_version` that is not a non-negative integer gives `DatabaseMigrationError`.
- **One transaction per migration, through op-sqlite's own `transaction()`.** It is exposed as `NativeConnection.transaction`, new in `native.ts`. Inside it run `up(tx)`, then `PRAGMA user_version = N`. op-sqlite runs `BEGIN TRANSACTION`, the body and `COMMIT`. On any throw, including from COMMIT, it runs `ROLLBACK` and rethrows (`node_modules/@op-engineering/op-sqlite/src/functions.ts`, `transaction`). Because `user_version` lives in the header page, setting it is part of the transaction and rolls back with it. Checked with a host SQLite: CREATE TABLE, then `user_version = 1`, then ROLLBACK leaves version 0 and no table.
  - Alternative: raw `BEGIN`/`COMMIT` through `execute`. Rejected: op-sqlite queues its transactions and batches behind a JS lock, and bypassing that lock would let a later `executeBatch` start inside our transaction.
  - `PRAGMA` takes no bound parameters, so `N` is interpolated. It is a validated integer from the list.
- **On failure: roll back, stop, keep the backup.** Migrations that committed before the failing one stay committed, each one whole, so the database is always at an exact version, never half of one. The error says which step failed and which version the database is now at: `Could not update fitness.db to schema v2 (x). That step was rolled back, so the database is at schema v1. The backup from before the update was kept.` After the loop, `user_version` is read again and must equal the target.
- **Settings states.** `encrypted` now carries `schemaVersion`: `Storage: encrypted (SQLCipher 4.21.0 community) · schema v1`. Two states are new:
  - `too-new`: `Storage: database is from a newer app version (schema v5; this app supports up to v1). Update the app to open it. The file was left unchanged.`
  - `migration-failed`: `Storage: update failed - <message>`.
  The existing `checking`, `unavailable`, `key-missing` and `error` states and texts are unchanged.

### Backup before migrating

- **A backup is made only when migrations are pending.** These steps all run before the first `BEGIN`:
  1. `PRAGMA wal_checkpoint(TRUNCATE)`. It must return `busy = 0` and `log = checkpointed`, otherwise nothing is migrated. TRUNCATE moves every committed WAL frame into `fitness.db` and truncates the WAL to 0 bytes (SQLite docs, "PRAGMA wal_checkpoint"), so the main file alone is the whole database.
  2. Byte copy `fitness.db` → `fitness.db.pre-v<target>.bak.tmp` in the app-private backup folder `files/db-backups/` (Android `filesDir`, created if missing). This uses expo-file-system `File.copy`, which on Android is `java.nio.file.Files.copy` on an IO thread (`expo-file-system/android/.../fsops/DestinationSink.kt`). See "Backup folder" below for why it is not `databases/`.
  3. Check that the copy is not empty and has the same size as `fitness.db`.
  4. `ATTACH DATABASE ? AS migration_backup` on the same connection, with no KEY clause. Then read `migration_backup.sqlite_master` and `migration_backup.user_version`, which must equal the current version, then `DETACH`.
     - Without a KEY clause, SQLCipher attaches with the main database's key. In `cpp/sqlcipher/sqlite3.c`, `attachFunc` says: "No key specified. Use the key from URI filename, or if none, use the key from the main database".
     - So this read proves that the copy is encrypted with the same key. A plaintext file, or one with another key, fails with "file is not a database" (the HMAC check on page 1).
     - The size check covers the one file ATTACH would accept anyway: an empty one.
  5. Rename the `.tmp` to `fitness.db.pre-v<target>.bak` with `File.move`, which is `renameTo` inside one folder and atomic. A half-written copy therefore never has the final name. A leftover `.tmp` is deleted before the next copy.
  If any step fails, the `.tmp` is deleted, `DatabaseMigrationError` "Could not back up fitness.db before updating it to schema vN. Nothing was changed." is thrown, and no migration runs.
- **The backup is named after the target version** (`pre-v3` is the file as it was before updating to v3). There is one backup per run, even if several migrations are pending.
- **An existing backup for the same target is kept** if it attaches and its `user_version` is at most the current one.
  - That only happens after a failed attempt. The database is not handed out until migrations succeed, so no app data was written in between.
  - The older file is then the state before *any* of these migrations, which is the one we want if an earlier step committed but was wrong.
  - An unreadable one is replaced.
- **After success, only the newest backup is kept.** Older `fitness.db.pre-v<1..target-1>.bak` files (and stray `.tmp` files) are deleted; the one just made stays.
  - Alternative: delete it on success. Rejected: a migration can "succeed" and still transform data wrongly, which is only noticed later. One database-sized file is a cheap safety net, and there is no server copy.
  - Alternative: keep all of them. Rejected: that grows with every schema change, and each old copy is more personal data at rest.
- **No backup when nothing is pending**, and then no file is touched: a normal launch costs one `PRAGMA user_version`.
- **Backup folder: `files/db-backups/`, not `databases/` (fixed after the first emulator run).**
  - The first version wrote the backup next to `fitness.db` in `databases/`. On the emulator, Settings showed "update failed - Could not back up fitness.db …" on every launch, and no `.bak` or `.tmp` file appeared.
  - Cause: every expo-file-system copy goes through `FilePermissionService` in expo-modules-core. It grants read and write only under the app's `filesDir` and `cacheDir`. For any other path it falls back to `File.canRead()` / `File.canWrite()`, and `canWrite()` is false for a file that does not exist yet, so the copy to a new `.tmp` in `databases/` is refused. Reading `fitness.db` passes, because it exists and the app can read it.
  - Fix: backups go in `files/db-backups/`, which is still app-private and still not in Android backup. `DatabaseFiles` now says which folder each call uses: `databaseSize` and `copyDatabase` read the live database in op-sqlite's folder, and everything else works in the backup folder. The ATTACH path is the backup file's plain path (`file://` stripped, percent-escapes decoded).
  - Alternative: create an empty file first so `canWrite()` is true. Rejected: that relies on a fallback in expo's permission check, and `copy` with `overwrite: false` would then refuse the existing file anyway.
- **The backup is excluded from Android backup** in the same way as `fitness.db`, because the current rules include only shared preferences (ticket 4).
- **The delete-all ticket must also delete the `files/db-backups/` folder** (`fitness.db.pre-v*.bak` and any `-wal`, `-shm` or `.tmp` leftovers).
- **`databaseFileExists` (the key-missing check) ignores backups.** Without `fitness.db` there is nothing to protect, and the backup cannot be read without the old key anyway.
- **Reading the backup creates no second op-sqlite object.** It is an ATTACH on the shared connection, so the crash-fix rule holds. The attached file is in WAL mode, because it is a byte copy. SQLite removes its `-wal`/`-shm` on DETACH, and `migrate` deletes any leftovers.

### Is copying `fitness.db` safe while the connection is open?

Yes, in this app, for the reasons below. The sources are SQLite's "How To Corrupt An SQLite Database File" (howtocorrupt.html) and the vendored `sqlite3.c` (SQLite 3.54.1 / SQLCipher 4.21.0).

- **Nothing else touches the file during the copy.** howtocorrupt §1.2, "Backup or restore while a transaction is active", says a raw file copy is safe only while no transaction is in progress.
  - There is one connection per process (`getDatabase`). `migrate` runs inside `openDatabase`, before that connection is handed to anyone.
  - Every `execute` is awaited, so the op-sqlite worker thread is idle while the copy runs. No statement, transaction or reactive query is in flight.
  - `fitness.db` is in app-private storage, so no other process opens it (only `run-as` or root while debugging).
- **The main file is complete.** howtocorrupt §1.4, "Mispairing database files and hot journals", lists copying a database file without its journal (here the `-wal`) as a cause of corruption. The TRUNCATE checkpoint, with `busy = 0`, moves everything into the main file and empties the WAL first, so there is nothing left to pair. The copier reads the checkpointed pages from the same OS page cache, even before they are fsynced.
- **The POSIX lock caveat was checked and accepted.** Sources: howtocorrupt §2.2, "Posix advisory locks canceled by a separate thread doing close()", and the comment at `sqlite3.c:42031`. Closing *any* file descriptor on a file drops all of the process's `fcntl` locks on it.
  - The Java copy opens and closes `fitness.db`. In WAL mode the connection keeps a SHARED lock on the database file for as long as it is open (`pager_unlock` in WAL mode only ends the read transaction, `sqlite3.c:61026`). So after the copy the kernel no longer holds that SHARED lock, while SQLite thinks it does.
  - That lock only protects against *another process*, for example one that would delete the WAL or change the journal mode when it closes. No other process opens this file.
  - Within the process, SQLite's unix VFS tracks locks in memory per inode (`unixInodeInfo`), so a future second connection in the app still sees them.
  - The WAL reader/writer locks are on `fitness.db-shm`, which is never copied, so they are not affected.
  - The page also notes that SQLite 3.51.0 added partial defenses; we ship 3.54.1.
  - Alternative that avoids the caveat: `VACUUM INTO` or `sqlcipher_export` into an attached file, which write the copy through SQLite (howtocorrupt §1.2 and the backup API page name `VACUUM INTO` and the backup API as safe on a live database). Rejected for this ticket: the plan asks for a byte copy, and a byte copy is the exact file, with nothing re-encoded. It is the fallback if a second process or connection ever appears.
- **Durability limit.** The copy and the rename are not fsynced (expo-file-system does not do it). If the device loses power right after migrating, the backup could be incomplete while the migration is durable. Accepted: the backup is a safety net for bad migrations, not for power loss, and SQLite's own WAL protects the database itself.

### Tests (migration system)

- **`db-migrate.test.ts`** runs `migrate` against a small model of a connection: tables and `user_version` that only change on COMMIT, an ATTACH that needs the main key, and an in-memory file map. It covers:
  - migration order, one transaction per migration, and `user_version` set inside it (the fake throws if it is set outside a transaction);
  - rollback on failure, with earlier versions kept, and a retry that re-runs only the failed step and reuses the backup;
  - refusing a newer version, with no write and no copy;
  - the backup steps in order and before the first BEGIN;
  - no backup and no file operation when nothing is pending, and a second run that does nothing;
  - only the newest backup kept;
  - every backup failure stops before migrating and leaves no `.tmp`: a blocked or failing checkpoint, a copy error, a size mismatch, an ATTACH or read failure, a plaintext or other-key copy, and a copy with the wrong version;
  - a broken migration list rejected before any statement, and bad `user_version` values;
  - the shipped list being contiguous, with migration 1 creating `app_meta`.
- **`db-database.test.ts`**: the open order now ends with `PRAGMA main.user_version`. A new database is migrated after the WAL switch. `DatabaseTooNewError` and `DatabaseMigrationError` close the connection and pass through unwrapped, without the key.
- **`db-storage-status.test.ts` and `settings.test.tsx`**: the encrypted text gains ` · schema v1`, and the new `too-new` and `migration-failed` states are covered. The Settings fake connection now models `user_version` and a transaction, and the mocked `databaseFiles` is in memory.
- **`db-native.test.ts`** covers `databaseFiles`: the database is read from op-sqlite's folder and copied into `files/db-backups/` without overwriting, the backup folder is created once and idempotently, moves overwrite, removes happen only if the file is present, and ATTACH paths are plain and decoded. It also covers the `transaction` wrapper. **`db-native-web.test.ts`** covers the web stubs.

### Emulator check (migration system)

Emulator `fitness_api36` (Android 16, x86_64), debug build with Metro, run by a script that taps the Settings tab and reads the status line through `uiautomator`.

- **First run: failed, fixed.**
  - After `pm clear`, Settings showed `Storage: update failed - Could not back up fitness.db before updating it to schema v1. Nothing was changed.`, and showed the same after a relaunch.
  - `databases/` held only `fitness.db` (4096 bytes, encrypted), with no `.bak` and no `.tmp`. So the failure path behaved as designed: nothing was migrated and nothing was left behind.
  - The cause was the write-permission check in expo-file-system (see "Backup folder" above). It was fixed by moving backups to `files/db-backups/`.
- **Fresh launch after `pm clear`, with the fix:**
  - Settings shows `Storage: encrypted (SQLCipher 4.21.0 community) · schema v1`, so `user_version` is 1, read in the app.
  - `files/db-backups/fitness.db.pre-v1.bak` exists, has 4096 bytes (the same as `fitness.db` after the checkpoint), and has no `-wal`/`-shm` left next to it.
- **The backup is encrypted with the same key.**
  - Its first 16 bytes are not `SQLite format 3`, and all 256 byte values occur in it, as expected for encrypted pages.
  - It is the file that passed the in-app ATTACH check with the main key, which is what proves it is readable with the same key.
  - `fitness.db` is encrypted too: random header, and the text `app_meta` does not occur in the file.
- **A relaunch does not migrate or back up again.** After a force-stop and relaunch, the backup's SHA-1 (`f3d6dae6…`) and mtime are unchanged, and logcat has no `FATAL` or `SIGABRT` lines.
  - The script did not capture the status text on the relaunch, so on the relaunch "schema v1" is shown by the unchanged files, not by a second reading of the screen.
- **`make release-smoke`** with the release APK rebuilt after the backup-folder fix: **20/20 launches passed**. That is 10 fresh launches (the first with no data, so it migrated and made the backup) and 10 over the existing data, with no crash and no fatal lines in logcat.

## Ticket: app lock

### KDF and PIN storage

- **PBKDF2-HMAC-SHA256 from Android itself, through a small local Expo module (`modules/pbkdf2/`)**, instead of an npm library. `javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")` is part of Android 8.0+ (AOSP, Apache-2.0), so nothing new is downloaded or licensed: the module is about 60 lines of our own Kotlin, autolinked from `modules/` (no `package.json`, so `make deps` has nothing new to check, and it passes). It runs as an Expo `AsyncFunction`, on a background thread, so the JS and UI threads stay free during the 0.8 s check.
  - Rejected: **`@noble/hashes`** (MIT, audited, pure JS). Measured with `node --jitless` as a stand-in for Hermes (no JIT): about 18,500 iterations/s, so 600,000 iterations would take about 30 s and block the JS thread. 50,000 iterations (2.7 s) would be far below the recommendation. It was installed for the measurement and removed again.
  - Rejected: **`react-native-quick-crypto`** (MIT): 6 MB, needs `react-native-nitro-modules` and six npm polyfill packages and brings its own OpenSSL build, all for one function.
  - Rejected: **`react-native-argon2`** (MIT, Argon2kt on Android): an old-architecture module with an AGP 4.1 buildscript and `react-native:+`; risky on RN 0.88. Argon2id would be better than PBKDF2 in theory, but for a 4–8 digit PIN the memory hardness gains little (see the limits below).
  - Kotlin side: the PIN goes in as a `CharArray` in `PBEKeySpec` (Android encodes it as UTF-8; PINs are ASCII digits anyway), `clearPassword()` and a zero-fill afterwards, salt and result as hex strings (no typed-array conversion questions). Iterations are bounded to 1–10,000,000 and the key length to 1–64 bytes.
  - Android 7 (API 24–25) has no `PBKDF2WithHmacSHA256`. There `isAvailable` is false and Settings says "App lock: not available on this device (needs Android 8.0 or newer)". Alternative: a hand-written PBKDF2 loop over `Mac("HmacSHA256")` for every API level. Rejected: our own crypto code for a small, shrinking share of devices.
  - iOS (not built): `expo-module.config.json` lists Android only, and `deviceCrypto.pbkdf2Available` is false off Android, so the lock is reported as unsupported there. The iOS ticket can add `CCKeyDerivationPBKDF` from CommonCrypto.
- **Known-answer test before the first real hash** (`pin.ts`, `checkKdf`): PBKDF2-HMAC-SHA256("password", "salt", 2, 32) must give `ae4d0c95…5474c43` (the value Node's `crypto.pbkdf2Sync` gives). It runs once per KDF function per process. So a native KDF that is not standard PBKDF2 can never write a record that another implementation (for example a future iOS one) could not check. It passed on the emulator (setting a PIN works only after it).
- **Parameters: 600,000 iterations (OWASP 2023 for PBKDF2-SHA256), 16-byte salt from `expo-crypto` `getRandomBytesAsync`, 32-byte result.** Measured on the emulator (Pixel 7 AVD, API 36, x86_64 on KVM, release build): 813 ms for one derivation when setting the PIN; see the emulator section for the unlock timings. Real phones are probably slower; 600,000 was kept because it is the published recommendation and the check runs off the JS thread with a "Checking…" text. The record stores its own iteration count, so the number can change later without breaking existing PINs (a re-hash on the next unlock is not built yet).
- **Record format `pbkdf2-sha256$<iterations>$<salt hex>$<hash hex>`**, parsed strictly: an unknown prefix, iterations outside 100,000–10,000,000, a salt that is not 32 lowercase hex characters or a hash that is not 64 gives `PinRecordError` instead of "wrong PIN". Errors never contain the PIN.
- **Constant-time compare** of the two hex strings: XOR over the full length with no early exit. JavaScript gives no hard timing guarantee; the KDF time dominates anyway, and the attacker cannot measure it without already running code on the phone.
- **Secure store, own namespace.** Items `pin_hash_v1`, `attempts_v1` and `biometrics_v1` under `keychainService: "app-lock"`, with the same options as the database key (`requireAuthentication: false`, iOS `WHEN_UNLOCKED_THIS_DEVICE_ONLY`). On Android that is a separate Keystore alias (`AES/GCM/NoPadding:app-lock:keystoreUnauthenticated`), so the lock and the database key never share a Keystore key. Not in the database: the lock must work when the database cannot be opened (key missing), and its state must not end up in a database export. Excluded from backup the same way as the database key (the `SecureStore` prefs file).
- **Input is `^[0-9]{4,8}$`** (ASCII only, so no Arabic-Indic digits that look the same but hash differently).

### Wrong PINs

- **Delays: three free (typos), then 30 s, 1 min, 5 min, 15 min, 30 min, 1 h, and 1 h for every later one** (`WRONG_PIN_DELAYS_MS` in `rate-limit.ts`). Like Android's own lock screen (30 s after 5), a bit stricter. A 4-digit PIN then takes years to guess by hand. No wipe after N attempts: that would let anyone holding the phone delete all data.
- **The attempt is counted before the slow check, and cleared when the PIN is right.** Otherwise killing the app during the 0.8 s check would skip the count. A test pins this.
- **Stored in the secure store as `{v:1, failures, last}`**, so a force-stop or restart keeps the wait (shown on the emulator). A value that cannot be parsed counts as the first delayed attempt starting now (fail closed), not as zero.
- **Wall clock.** If the clock is before the last attempt (set back), the full wait starts again. Setting the clock forward skips the wait; that needs an unlocked phone and access to its settings. A monotonic clock does not survive a restart (and `CLOCK_MONOTONIC` stops in deep sleep), so it cannot replace this. Accepted and documented.
- **One operation at a time** (`serial` queue in `app-lock.ts`), so two quick submissions cannot both pass the wait check.
- **The same counter applies in Settings** (turning off, changing the PIN): Settings is not a way around the delay.
- **A successful fingerprint clears the count**, because the owner has proven who they are. Fingerprints are allowed during a PIN wait; BiometricPrompt has its own lockout.

### Lock screen and state

- **A pure reducer (`lock-state.ts`)** with phases `loading`, `error`, `locked`, `unlocked`, so every transition is tested without React or AppState. `AppLockGate` in the root layout feeds it the stored status and `AppState` changes.
- **Cold start: nothing of the app is mounted until the right PIN** (`contentReady`). So no screen opens the database or reads data before unlock. **After a background lock the screens stay mounted** under the opaque, full-screen lock screen, with `importantForAccessibility="no-hide-descendants"`, `accessibilityElementsHidden` and `pointerEvents="none"`, so an unfinished entry is not lost and TalkBack cannot read what is behind it. The emulator UI dump of the lock screen contained no app text. Alternative: unmount on every lock. Rejected: it throws away navigation and form state every 30 s in the background.
- **While the status is read (`loading`) and when it cannot be read (`error`) the gate draws an opaque view with nothing of the app** (fail closed). `error` has a "Try again" button.
- **Timeout 30 s (`LOCK_TIMEOUT_MS`), measured from the first `background` event, wall clock.** A clock that went backwards while away locks too. iOS `inactive` (app switcher) is ignored; only `background` counts.
- **The fingerprint prompt opens by itself once per lock** (`lockCount`), not on every render, so cancelling it does not reopen it; the "Use fingerprint" button opens it again.
- **PIN pad instead of a `TextInput`**: no keyboard app sees or learns the PIN, no autofill, and the dots show only the length. Keys have accessibility labels ("Digit 1", "Delete digit", "Unlock").
- **No reset text** on the lock screen: the PIN cannot be reset; "Delete all" in Settings (later ticket) is the way back, and until then clearing the app's storage in Android Settings. Both erase all data. The Delete-all ticket will have to reach its button from the lock screen, because Settings is behind the lock.
- **Not done here (privacy-hardening ticket):** `FLAG_SECURE`. With the 30 s grace period the app is still unlocked when it goes to the background, so the recents thumbnail can show content. Done in the privacy-hardening ticket: `plugins/with-secure-window.js` sets FLAG_SECURE in MainActivity.onCreate.

### Biometrics

- **`expo-local-authentication` 58.0.3 (MIT)**, installed with `npx expo install`. Its only npm dependency is `invariant` (MIT); on Android it depends on `androidx.biometric:biometric:1.2.0-alpha04` (Apache-2.0, AOSP Jetpack). No Google Play services, no network code. `make deps` passes. Gradle now resolves `androidx.biometric` to 1.2.0-alpha04 for `expo-secure-store` too (it asked for 1.1.0); that library is only used for its prompt, and the database key never uses authentication.
- **Only Class 3 (`biometricsSecurityLevel: 'strong'`)**: fingerprint yes, a weak 2D face unlock no (reported as "not enrolled"). **`disableDeviceFallback: true`**: the system prompt does not offer the device PIN/pattern; the app's PIN is the fallback, on the lock screen. AndroidX needs a negative button then, so `cancelLabel: 'Use PIN'` is always passed.
- **Turning it on needs a PIN and one successful fingerprint prompt**, so it is only on when it works. Turning it off needs nothing (it only makes the lock stricter). Turning the lock off or setting a new PIN clears it.
- **Biometrics do not unlock any key.** The database key stays independent (ticket 4): a biometric-bound Keystore key would become unusable when a fingerprint is added, which would lock the data for good.
- **`USE_BIOMETRIC` unblocked; `USE_FINGERPRINT` stays blocked.** `USE_FINGERPRINT` is only needed below Android 9 (API 28), where androidx.biometric falls back to the old `FingerprintManager`. From API 28 on, `FingerprintManager` and `BiometricPrompt` accept `USE_BIOMETRIC`. The app's `minSdk` is 24, so instead of keeping a deprecated permission for Android 7–8.1, `src/platform/biometrics.device.ts` reports `no-hardware` below API 28 and the PIN works alone there. Alternative: keep `USE_FINGERPRINT` with `android:maxSdkVersion="27"` through a config plugin. Rejected for now: one more plugin and a deprecated permission for old devices; it can be added if someone asks. The release APK lists `USE_BIOMETRIC` and not `USE_FINGERPRINT` (`aapt`, below).
- **The `expo-local-authentication` config plugin is not added to `app.json`**: on Android it adds nothing, and its only option is the iOS Face ID text, for the iOS ticket.

### Emulator check (app lock)

Emulator `fitness_api36` (Pixel 7 AVD, Android 16 / API 36, x86_64, AOSP image without Play services), release APK of this branch, driven with `adb` and `uiautomator`. Every emulator step ran under the shared `flock -o` lock; other agents used the emulator between steps, so each demo installed the APK fresh in one locked block.

- **PBKDF2 timing (600,000 iterations), release build:** 813, 864, 890, 839, 865, 865 and 780 ms (one PIN setup and six unlock checks, measured with a temporary log line that is not in the final APK). The 2-iteration self-test took 0–1 ms.
- **Set PIN:** Settings → Turn on app lock → 2580 twice → "App lock: on".
- **Cold start:** force-stop + start → lock screen. A UI dump of the lock screen held no app text.
- **Wrong PINs:** three times "Wrong PIN.", the fourth "Try again in 30 s." with the keys off. Force-stop and relaunch 5 s later: "Try again in 23 s." (the wait survived the restart). After it ran out, 2580 opened the app. A sixth wrong PIN in an earlier run gave "Try again in 5 min".
- **Background:** 10 s in the background → still unlocked; 35 s → locked.
- **Fingerprint:** device PIN set with `locksettings set-pin 1111`, then a fingerprint enrolled through `android.settings.FINGERPRINT_ENROLL` with `adb -e emu finger touch 1` (3 touches; `dumpsys fingerprint` then showed one enrolled print). Turning on "Unlock with fingerprint" showed the confirm prompt, one touch switched it on. After a relaunch the prompt opened by itself; "Use PIN" closed it and showed the PIN pad. After 35 s in the background the prompt opened again and one touch unlocked the app. Android hides the biometric prompt from `screencap` (secure window), so those screenshots are black.
- **Permissions, release APK (`aapt dump permissions`):** `USE_BIOMETRIC` (new), no `USE_FINGERPRINT`, no INTERNET or other network permission; the rest unchanged from ticket 4 (`READ/WRITE_EXTERNAL_STORAGE` maxSdk 32, `SYSTEM_ALERT_WINDOW`, `VIBRATE`, the app's own `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`).
- **`make release-smoke`:** 20/20 launches passed (10 fresh, 10 over existing data) with the final release APK (SHA-256 `4a5cce63…ad345047`). The smoke test starts with the lock off, so it covers the gate's load path, not the PIN entry.
- Afterwards the device PIN was removed again (`locksettings clear --old 1111`, which also removes the fingerprint; `dumpsys fingerprint` had counted 4 accepted touches), so other agents' scripts do not meet a secure keyguard. The README shows how to set both up again.

### Platform interface

- **Behind the platform interface (done in the rebase onto main).** `src/lock/` imports no device module; `src/lock/index.ts` builds the real `LockBackend` from `@/platform`:
  - **Secret store:** `createSecretStore({ service: 'app-lock' })` (the existing capability, same options as the database key: no user authentication, this device only).
  - **`biometrics`:** `src/platform/biometrics.device.ts` is now implemented (it was a `not-implemented` stub) on expo-local-authentication, with the interface from the platform ticket. `allowDeviceCredential` (default false) maps to `disableDeviceFallback`; the app lock passes false. Web still rejects with `PlatformUnavailableError`.
  - **New capability `crypto`** (`crypto.ts`, `crypto.device.ts`, `crypto.device.web.ts`, exported as `deviceCrypto`): `randomBytes` (expo-crypto) and `pbkdf2Sha256` (`modules/pbkdf2`), plus `pbkdf2Available` (false on Android 7, iOS and web). `CapabilityName` gained `'crypto'`. The database still takes its key bytes in `src/db/native.ts` (its own device boundary); it could switch to `deviceCrypto.randomBytes` later.
  - **Guard:** `modules/pbkdf2` is banned outside `src/platform/` like the Expo device modules: a `regex` pattern in `no-restricted-imports` (any relative path ending in `modules/pbkdf2`, with or without a subpath) and the same in the `require()`/`import()` selectors (`LOCAL_DEVICE_MODULES` in `eslint.config.js`). `scripts/platform-import-guard.test.js` covers it.
- Tests reach every device mock through `jest.requireMock`: `platform-biometrics.test.ts`, `platform-crypto.test.ts` (including `../../modules/pbkdf2`), and `lock-platform-backend.test.ts` (which mocks `@/platform` itself).

### Tests

- `lock-pin.test.ts` (real Node PBKDF2): record format and values equal to `crypto.pbkdf2Sync`, salts differ, the KAT runs first and a wrong KDF is refused, wrong RNG output, corrupt records (10 kinds), PIN validation, constant-time compare reads every character.
- `lock-rate-limit.test.ts`: the delay table, countdown, clock set back, round trip, 9 kinds of corrupt stored state.
- `lock-app-lock.test.ts` (in-memory secure store, fast fake KDF with the real KAT): off by default, only the hash stored, wrong/right PINs, growing waits, no check during a wait, wait across a restart, counted before the check (a KDF that never returns), one check at a time, storage errors, change PIN, turn off, biometrics on/off/unlock/cancel/lockout/removed fingerprint.
- `lock-state.test.ts`: every reducer transition (cold start, timeout boundary, first background event, clock backwards, lock off, settings changes, ignored events).
- `platform-biometrics.test.ts`: availability (strong, weak-only, no hardware, API 27/28, iOS), prompt options with and without the device credential, the mapping of every error code, web rejects.
- `platform-crypto.test.ts`: random bytes, the PBKDF2 call, unavailable on Android 7 and iOS, web rejects.
- `lock-platform-backend.test.ts`: `defaultAppLock` uses the `app-lock` service, a salt from `deviceCrypto` and its PBKDF2, and a fingerprint prompt without the device credential.
- `app-lock-gate.test.tsx` and `app-lock-settings.test.tsx`: the screens with a real `createAppLock` on the fake backend: cold-start lock with no app mounted, loading and error screens, wrong PIN and wait, wait after a restart, background lock at 30 s and not at 29.999 s with the app hidden underneath, fingerprint auto-prompt, cancel and retry; Settings turn on (twice, mismatch, cancel, max 8 digits), turn off with wrong and right PIN, the wait in Settings, change PIN, fingerprint switch on/off/cancelled, not-enrolled and no-hardware.
- Not tested in Jest: the Kotlin module and the real prompt (emulator only).
## Ticket: encrypted export

Format: [docs/backup-format.md](backup-format.md). Code: `src/backup/`, `src/components/export-backup.tsx`, `modules/backup-argon2/`, `scripts/inspect-backup.js`.

### Format

- **One binary file: header, AES-256-GCM ciphertext, 16-byte tag.** The header holds magic `\x89FITBAK\n`, format version, header length, payload type, KDF id and Argon2 settings, salt, AEAD id, nonce, schema version (`PRAGMA user_version`), creation time, ciphertext length, key check, app version and a SHA-256 checksum. All big-endian, no alignment. Alternative: JSON header plus Base64 body. Rejected: a binary header has one exact byte form, which the checksum and the GCM additional data need.
- **The whole header, checksum included, is the GCM additional data.** A changed header byte is caught by the checksum, and a changed header with a recomputed checksum is caught by GCM.
- **The checksum is checked before the KDF, the format version before the checksum.** A damaged or foreign file is refused without the passphrase and without the slow KDF. A newer format may lay the header out differently, so its version is read first and the message says "update the app first".
- **Key check = bytes 32–47 of a 48-byte Argon2id output; the AES key is bytes 0–31.** It tells "wrong passphrase" apart from "damaged file", which the import flow needs. Guessing against it costs one Argon2id run, the same as guessing against the GCM tag. Alternative: HKDF from a 32-byte output. Rejected: one more primitive for the same result.
- **Unknown ids, lengths or payload types are `corrupt-header` within version 1.** New algorithms or payloads need a new format version, so a version 1 reader never has to guess.
- **KDF bounds for readers: memory 19–256 MiB, 1–10 passes, 1–4 lanes; the writer checks the same bounds.** The lower bound stops a crafted file with weak settings, the upper bound stops a file that makes the phone allocate gigabytes. Tested in `backup-format.test.ts` and `inspect-backup.test.js`.
- **The passphrase is NFC-normalised, then UTF-8.** Precomposed and combining accents give the same key on every keyboard. At least 12 characters (code points), at most 1024.
- **App version is printable ASCII, 1–64 bytes**, so the reader needs no UTF-8 decoder (Hermes' `TextDecoder` options were not checked).
- **u64 fields (creation time, ciphertext length) are written as two u32**, so no BigInt is needed; values above 2^53 are refused.

### Payload: no plaintext on disk

- **Payload = random 32-byte inner key + a SQLCipher 4 copy of `fitness.db` encrypted with that key.** The copy is made on the shared connection (`getDatabase()`): `ATTACH DATABASE ? AS backup_export KEY ?` with `x'<hex>'` (bound parameters), `SELECT sqlcipher_export('backup_export')`, `PRAGMA backup_export.user_version = N`, `DETACH`. Then the file is read into memory and deleted with its `-journal`, `-wal` and `-shm` names, in a `finally`. No second op-sqlite object is opened, as the release-crash rule requires.
- **The temp file lives in the app's private cache folder and is never plaintext**: its key only exists in memory. A file left by a killed export is unreadable and is deleted at the start of the next export (`backup-export-*` names only).
- **SQLite's own temp files stay in memory**: op-sqlite builds SQLCipher with `SQLITE_TEMP_STORE=3`, so `sqlcipher_export` writes no temp files. No `PRAGMA temp_store` change was needed for the compiled-in setting; `openDatabase` also sets `PRAGMA temp_store = MEMORY` on every open (privacy-hardening ticket).
- **A sanity check refuses a copy that starts with `SQLite format 3`** or is not a whole number of 4096-byte pages.
- **The inner layer is kept on import too**: the payload can go to a temp file in the same form and be attached with the inner key, so import also never writes plaintext. Alternative: plaintext SQLite bytes as the payload (`VACUUM INTO` or an unencrypted ATTACH). Rejected: that needs a plaintext file on disk for a moment, on both export and import.
- **The whole database is held in memory** (copy, ciphertext, file: about three times its size). Fine for a personal fitness database; streaming would need chunked AES-GCM and is left until a database gets large.

### Argon2id library: native, vendored reference C code

- **Measured on the emulator (`fitness_api36`, x86_64, Android 16), release build, with a temporary benchmark that was removed again:**

  | Implementation | Setting | Time |
  | --- | --- | --- |
  | `@noble/hashes` 2.5.1 `argon2id` (pure JS, MIT) on Hermes | 8 MiB, t=1 | 659 ms |
  | same | 16 MiB, t=1 | 1297 ms |
  | same, extrapolated (time is linear in memory × passes) | 64 MiB, t=3 | about 15.6 s, with the JS thread blocked |
  | vendored Argon2 reference C (`ref.c`, `-O3`) via JNI | 64 MiB, t=3 | 233, 200, 201 ms (3 runs) |
  | same, inside a real export (logcat `BackupArgon2`) | 64 MiB, t=3 | 362 ms |

  Both gave the same bytes as Node's `crypto.argon2Sync` for the same input. On a phone's ARM cores both would be several times slower; pure JS would then take close to a minute with a frozen UI. So **native**.
- **Why vendored C and not a published native library.** `react-native-argon2` 4.0.0 (MIT) is an old-architecture bridge module whose salt is a JS string and which pulls a prebuilt `.so` (Argon2kt) from Maven. `react-native-quick-crypto` 1.1.12 (MIT) needs `react-native-nitro-modules` and brings all of OpenSSL's API to JS. A Kotlin implementation (Bouncy Castle) keeps the 64 MiB in the Java heap and would need an 8 MB jar. The reference C code is the code behind libargon2, `argon2-cffi` and `node-argon2`; it is small (about 25 KB per ABI), needs no dependency and compiles from source in our build.
- **Source of the C files:** the `argon2/` folder of the `argon2` npm package 0.45.3 (MIT; it pins `P-H-C/phc-winner-argon2` as a git submodule), fetched with `npm pack` into a scratch folder. Only `ref.c` and the files it needs; the SSE/AVX variant, CLI, tests and build files were left out. Not compared byte for byte with an upstream tarball. Instead the output is cross-checked: the emulator-made fixture decrypts with Node's OpenSSL Argon2id, and a desktop build of the same files matched `argon2Sync`. File hashes are in `modules/backup-argon2/vendor/argon2/README.md`.
- **Local Expo module `modules/backup-argon2`**, autolinked from `modules/` (Expo's default `nativeModulesDir`), so `make deps` (npm packages only) has nothing new to check: no npm or Maven dependency was added. License: CC0 1.0 / Apache-2.0, both open source. No network code.
- **`ARGON2_NO_THREADS` is not set**; with parallelism 1 no thread is started. `thread.c` stays so that a backup with 2–4 lanes can still be read.
- **Defaults stay at 64 MiB, t=3, p=1** (RFC 9106's second recommended option, one lane), although the emulator needs only 0.2–0.4 s. The emulator runs x86_64 code on a desktop CPU; a low-end ARM phone running the portable `ref.c` is expected to be several times slower, and nothing has been measured on a real phone yet. The header stores the settings, so raising them later changes no format. Follow-up: measure on a real low-end phone and raise t (or memory) to about 1–2 s there.

### AES-GCM, SHA-256 and random bytes: expo-crypto

- **`expo-crypto` 58.0.9 (MIT, already a dependency)**: `AESEncryptionKey.import`, `aesEncryptAsync` with `nonce: { bytes }`, `tagLength: 16` and `additionalData`, `AESSealedData.fromParts` for decryption (Android: `javax.crypto` `AES/GCM/NoPadding`), `digest(SHA-256)` and `getRandomBytesAsync` (`SecureRandom`). The nonce and salt come from our own random call, so the header can be written before encryption. That the output is standard GCM is shown by Node decrypting the emulator file.
- **All device calls are in `src/backup/native.ts`** (expo-crypto, expo-file-system, expo-constants, the Argon2 module), with `native.web.ts` rejecting everything and `isBackupAvailable = false`. When `feat/platform-interface` merges, this file moves into `src/platform/` as one piece. The rest of `src/backup/` gets the primitives through a `BackupCrypto` object, so Jest runs the real format code on Node's crypto (`src/__tests__/helpers/node-backup-crypto.ts`).

### Saving the file

- **Folder picker, then write**: `Directory.pickDirectoryAsync()` (Storage Access Framework), `createFile(name, 'application/octet-stream')`, `write(bytes)`. No storage permission is needed. If the write fails, the half-written file is deleted. Cancelling the picker (`ERR_PICKER_CANCELLED`) returns to the form with "nothing was saved".
- **The folder is picked first**, before the copy and the KDF, so a cancelled picker costs nothing.
- **expo-file-system keeps a persisted read/write grant on the picked folder** (`takePersistableUriPermission`). Not removed: a later "export to the same folder" can use it, and the user can revoke it in Android settings.
- **File name `fitness-backup-YYYYMMDD-HHMMSS.fbak`** in local time. The provider adds " (1)" if the name exists; the success message shows the final name.

### UI

- **Settings shows an "Export backup" button that opens an inline form**, instead of a new route. A new file in `src/app/` would become a tab. Two hidden fields (`secureTextEntry`, no autocorrect, `autoComplete="off"`), the strength hint, the mismatch message, Cancel and "Choose folder and export". During the export a spinner and the stage ("Copying the database…", "Deriving the key…", "Encrypting…", "Saving the file…"); then the saved name, folder and size, or "Export failed: …".
- **Strength hint** (`src/backup/passphrase.ts`): length × log2(character classes), capped by the number of distinct characters. Under 12 characters "Too short" blocks the export; below 60 bits "Weak", below 80 "Fair", else "Strong". Weak but long-enough passphrases are allowed. A rough estimate, not zxcvbn (which would add 800 KB of word lists).
- **The passphrase is cleared after a successful export or Cancel**, and kept after a cancelled picker or an error, so the user can retry.
- **One export at a time** (module flag), on top of the button being replaced by the progress view.

### Tests

- Jest: `backup-format.test.ts` (header round-trip and exact bytes, encrypt/decrypt, NFC, tamper detection for every header byte, a recomputed checksum, ciphertext and tag bits, wrong passphrase, truncation at many lengths, trailing data, bad magic, unknown versions, unknown ids, KDF bounds on write and read, no KDF before passphrase-free checks), `backup-export.test.ts` (snapshot SQL order, raw key, temp files deleted on success and failure, leftovers, the export flow with a fake picker), `backup-passphrase.test.ts`, `export-backup.test.tsx` (form, hint, progress, success, cancel, error), Settings tests (button on native, "not available" on web) and `backup-fixture.test.ts` (the app reader opens the emulator file; a file from the app writer passes `inspect-backup.js`).
- node:test: `scripts/inspect-backup.test.js` (`make test-inspect-backup`, in `make check` and `npm run check`): the emulator fixture, tamper cases, payload checks (wrong inner key, damaged page, plaintext payload, user_version mismatch) and the CLI.
- **The fixture `scripts/fixtures/backup-v1-emulator.fbak` (28.8 KB) was exported by the release build on the emulator** from a database with a temporary 200-row table `export_test` (seeded by the temporary benchmark build). Passphrase: `emulator test passphrase 2026`, a test value. It pins the format: a change that breaks reading old files fails the tests.

### Emulator check (release build, `fitness_api36`)

- Export through Settings → Documents/Backups → "Use this folder" → Allow: "Backup saved as fitness-backup-20261229-211104.fbak in Backups (28 KB)". Pulled with `adb pull`, `inspect-backup.js` reported format 1, app 1.0.0, schema 0, Argon2id 64 MiB/t=3/p=1, 7 SQLCipher pages with valid HMACs, `integrity_check` ok, `export_test: 200 rows`; a wrong passphrase gave `wrong-passphrase`.
- After the export, `cache/` (as root) held only `oat_primary/`; no `backup-export-*` file anywhere in the app's storage; `grep -r plaintext-marker` (a string in every seeded row) found nothing in the app's storage or the backup folder.
- Screen recording frames show the "Deriving the key…", "Encrypting…" and "Saving the file…" progress states.
- The run above used the release build with the temporary benchmark and seed button. The final build (without them) was checked the same way: on a fresh install (empty database) the export gave a 4273-byte file (1 SQLCipher page, `integrity_check` ok, 0 tables), Argon2id took 318 ms, again no temp file was left, and `make release-smoke` passed 20/20 launches.
- The emulator was shared with another ticket's agent, which reinstalled the app between lock blocks; each check above therefore ran as one script inside one `flock -o` block (install, export through the picker, pull, root listing).

### Not done

- iOS: the module has no iOS target yet (`expo-module.config.json` lists Android only); the same C files would compile there.
- Import (separate ticket): `decryptBackup` and `parseBackup` already return the error codes the import flow needs.
- Real-phone KDF timing, see above.

## Ticket: GTIN-14 normalisation

The app (`src/barcode/gtin.ts`) and the reference-data build (`tools/refdata/gtin.py`) must turn a barcode into the same GTIN-14, or a scanned code never matches `off_nl.db`.

### Rules

- **Lengths 8, 12, 13 and 14, ASCII digits only, left-padded with zeros to 14.** EAN-8, UPC-A, EAN-13 and GTIN-14 are the GS1 GTIN lengths. Every other length, letters, signs, inner spaces and non-ASCII digits (Arabic-Indic, fullwidth) are invalid.
- **GS1 mod-10 check digit**, computed on the 14-digit form (leading zeros do not change it).
- **All-zero codes are invalid** (new). Their check digit is 0, so the old helper accepted `00000000` as a product.
- **Only ASCII whitespace around the code is stripped** (space, tab, CR, LF, VT, FF) (new). Python's `str.strip()` and JS `trim()` strip different Unicode sets (JS strips the BOM, Python does not), so both now strip the same explicit set. A no-break space or BOM makes the code invalid.
- **The GTIN rules look at the GTIN-14 form**, so UPC-A `036000291452`, EAN-13 `0036000291452` and GTIN-14 `00036000291452` always give the same answer, as GS1 says they are the same GTIN. The one exception is RCN-8 (a GTIN-8 rule): it applies only when the scanned code had 8 digits. A 12-digit UPC-A with leading zeros, such as `000023456785`, is a product, not an RCN-8, so the classifier passes the digit count in.

### Weighed and in-store codes: flagged, and never a product id

- **Restricted circulation numbers (RCNs) are classified `restricted`:** GS1 prefixes 02, 04 and 20–29 of a GTIN-12/13 (UPC-A number system 2 and 4 are the same codes as EAN-13 02 and 04), and GTIN-8 starting 0 or 2 (RCN-8). They carry a weight, price or shop-internal number. `normalise_gtin14` / `normaliseGtin14` return `None`/`null` for them, so the build script will skip them and they are never saved as a product barcode.
- **Flag, not only skip.** `classify_barcode` / `classifyBarcode` return `product`, `restricted` (with the GTIN-14, for display) or `invalid`. The build script only needs "skip", but the scanner must tell "weighed item, can't be looked up" apart from "unknown barcode", which opens the label scanner. Saving a user food must also refuse a restricted code.
- **Fixes in `gtin.py`:** UPC-A number system 2 (`"2…"` 12 digits, padded `002…`) was accepted as a product, because the check read `gtin14[1:3]` as `02`. Prefixes 02 and 04 and RCN-8 were not handled at all. `is_weighed_code` was renamed `is_restricted_code`, because 04 and RCN-8 are in-store numbers, not always weighed.
- **Wider than the concept's "20–29"** on purpose: 02, 04 and RCN-8 are just as shop-specific, so a match in the database would be wrong. A GTIN-14 with an indicator digit (1–9) is never an RCN, so `1 20…` stays a product (a case of products).
- **Not handled:** GTIN-14 indicator 9 (variable-measure trade item; consumers don't scan cases), ISBN/ISSN (977–979, valid GTINs, kept), coupons (05, 99, 981–984; kept as products, harmless because no food matches them). Country-specific layouts of 20–29 (price vs weight) are not decoded.

### UPC-E: expanded to UPC-A, only when the scanner says UPC-E

- **8 digits alone cannot tell UPC-E from EAN-8.** The old helper read every 8-digit code as EAN-8: a UPC-E code was then rejected (wrong check digit) or, in about 1 in 10 cases, accepted as the wrong EAN-8.
- **Decision: expand.** `expand_upce` / `expandUpcE` turn an 8-digit UPC-E (number system 0 or 1, the GS1 rules for last digit 0–2, 3, 4 and 5–9) into the 12-digit UPC-A and check the check digit. `normalise_gtin14(raw, upc_e=True)` / `normaliseGtin14(raw, { upcE: true })` use it. Without the flag, 8 digits are EAN-8. The scanner reports the symbology, so the app passes the flag: ZXing on Android, and AVFoundation/Vision on iOS. Phase 5 must check how iOS reports UPC-E (8 digits as `upce`, or already expanded) and pass the flag only for 8-digit UPC-E. Alternative: reject UPC-E. Rejected because small US products (imported sweets, drinks) only carry UPC-E.
- **Open Food Facts keeps 8-digit codes as 8 digits (review round 1).** Its `normalize_code_zeroes` does not expand UPC-E, so an OFF product printed as UPC-E may be stored under the 8 UPC-E digits, while the app looks it up under the expanded UPC-A. **Rule for the future build script** (none exists yet, so this is not code): for an 8-digit OFF code that is also a valid UPC-E (number system 0 or 1, `expand_upce(code)` is not `None`), index the product under both its EAN-8 reading (`normalise_gtin14(code)`, if that is a product) and `normalise_gtin14(code, upc_e=True)`. A scanned UPC-E (expanded in the app) and a scanned EAN-8 then both match. The extra index row costs almost nothing; a wrong EAN-8/UPC-E collision would need two real products with the same 8 digits, which this subset is unlikely to have.
- **Only the 8-digit form is accepted.** The 6- and 7-digit forms (no number system or no check digit) are ambiguous; ZXing returns 8 digits.
- **Non-canonical UPC-E is accepted on purpose (review round 1).** Some 8-digit inputs are not the form GS1 would compress their UPC-A to, but they still expand to a valid UPC-A, so rejecting them gains nothing. A comment in both files says so.

### Parity

- **`tools/refdata/tests/gtin_vectors.json` holds about 80 classify/normalise vectors (product, restricted and invalid, some with the UPC-E flag), plus sections for UPC-E expansion, `check_digit_ok`, `compute_check_digit` and `is_restricted_code`.** pytest (`test_gtin.py`) and Jest (`src/__tests__/barcode-gtin.test.ts`) both run every section. The three former Python-only weighed/neighbour/indicator tests moved into the vectors (review round 1). Both suites keep a few own tests ("every UPC-A number system classifies like its EAN-13 form", UPC-E defaults).
- **`compute_check_digit` and `is_restricted_code` raise on bad input (review round 1)**: `ValueError` / `Error` unless the body is 7, 11, 12 or 13 ASCII digits, or the GTIN is exactly 14 ASCII digits. Empty input raises too. Before, Python and TypeScript disagreed there (Python raised on non-digits, TypeScript returned a number). `check_digit_ok` still returns `False` for anything that is not 8, 12, 13 or 14 ASCII digits, and the classify functions never raise.
- **The parity guard is `make check`**, whose `test` target runs `test-py` and `test-js`. No separate diff script: identical vectors in both suites are enough.
- **The JSON is plain ASCII** (`\u` escapes for the non-ASCII cases), so no editor or OS can change the bytes. Jest reads it with `fs` instead of `import`, so the app bundle never contains test data.
- **The TS port is a straight port** (same function names in camelCase, same branch order). It has no dependencies.

### Checks

- No UI in this ticket, so no emulator run and no screenshot. The scanner screen will call `classifyBarcode` in phase 5.

## Ticket: exercise library seed

The app ships with a text-only exercise library that the lifting screens can pick from. Nothing is fetched at runtime.

### Source and license (verified)

- **Used: free-exercise-db** (https://github.com/yuhonas/free-exercise-db), pinned to commit `a304abf2afcf2d2e89db658431f2a1ae52b5ebf1`. Its `LICENSE` file, checked at that commit, is **The Unlicense**: "This is free and unencumbered software released into the public domain." The file is committed as `tools/refdata/exercises/raw/LICENSE` (SHA-256 `6b0382b1…`). The data file checked is `dist/exercises.json` (897 exercises, SHA-256 `92bc8e1d…`), committed as `tools/refdata/exercises/raw/free-exercise-db-exercises.json`.
- **Attribution:** not required by the Unlicense. The attribution text we use is "Exercise names and instructions: free-exercise-db by yuhonas, public domain (Unlicense)". The seed file's `source` and `license` fields name the source and license; the full attribution line is only in this section. It is not yet shown in the app; an About/attribution screen is a later ticket.
- **Startup cost (accepted):** the seed is a static import (about 860 KB of JSON), so it is parsed on every cold start, not only when the migration runs. Acceptable for now; if startup time matters, load it lazily inside the migration instead.
- **wger: left out.** This ticket did not verify wger's data license, so its data is not used. A later ticket can add it after the license for the exercise text is checked and any share-alike or attribution duty is designed in.
- **Images are not used** (text only, per the concept). The `images` field is dropped.

### Build (`tools/refdata/exercises/`)

- `source.py` pins the commit and the SHA-256 of each file. `download.py` (`make refdata-exercises-download`, needs network) downloads them once and refuses to write anything that does not match the pin. It is separate from the build.
- `build_seed.py` (`make refdata-exercises`, offline) checks the committed raw files against the pins, validates every exercise and writes `src/exercises/exercise-seed.json`. It fails without writing if any row is bad. Validation: a unique non-empty `id`; non-empty `name`, `category` and `equipment`; at least one primary muscle; secondary muscles may be empty; `instructions` is a list of strings (blank steps are dropped; two exercises have none).
- The build is deterministic. `tools/refdata/tests/test_exercises.py` fails if the committed seed differs from the build of the committed raw file, so `make check` catches a stale seed.
- The seed file records `source`, `license` and `sourceCommit`. Source order is kept.

### Schema: migration 0002

- `exercises` (STRICT): `id` TEXT PK (the free-exercise-db id, for example `3_4_Sit-Up`), `name`, `category`, `primary_muscles` and `secondary_muscles` (JSON arrays of names), `equipment`, `instructions` (steps joined with newlines), `source`, `archived` INTEGER NOT NULL DEFAULT 0 with `CHECK (archived IN (0, 1))`, `created_at` (UTC ISO text).
- **The seed runs inside migration 0002**, in the same transaction, through `insertExerciseSeed`. The insert is `INSERT OR IGNORE` keyed on `id`, so running it again adds nothing, and a row that exists is never changed. An archived row stays archived. Later library updates need a new step; that is out of scope here.
- Read API (`src/exercises/library.ts`): `listExercises` (non-archived, by name), `searchExercises` (non-archived, name contains the text, ignoring case for ASCII; `%`, `_` and `\` are literal), `getExercise` (by id, archived or not, with an `archived` flag). Everything goes through the connection from `getDatabase()`; there is no device import.

### Tests

- Jest: `exercises-seed.test.ts` (seed shape; insert once; re-run adds nothing; archived row kept archived and not overwritten; archived must be 0 or 1), `exercises-migration.test.ts` (version and list validate; table and rows created on a v1 database; a failing seed insert rolls back the table and the version), `exercises-library.test.ts` (list, search, get). The SQL tests run on Node's built-in SQLite (`src/__tests__/helpers/memory-sql.ts`), not SQLCipher. The encrypted path is covered by the existing migration tests.
- pytest: `test_exercises.py` (validator rules and error reporting, deterministic build, committed seed matches, pinned hashes checked, changed raw file refused).

### Not done

- No UI, no user exercises (the `source` column is there for them), no muscle or equipment filters, no wger data, no attribution screen.

## Ticket: custom exercises with archive instead of delete

### Archive, never delete

- An exercise is never hard-deleted. "Delete" in the UI will call `archiveExercise`, which sets `archived = 1`. Workouts and sets keep pointing at the row, so history survives, and `getExercise` still returns it with `archived: true` so history can show it as archived.
- Archived rows are hidden from pickers (`listExercises`, `searchExercises`). `unarchiveExercise` brings them back. Both work for seeded and custom rows.
- `src/exercises/write.ts` has no delete, remove, drop or purge function. `exercises-custom.test.ts` checks the exports and fails if one appears.
- No migration: the existing `exercises` table already has `source` and `archived`, so custom rows fit without a schema change. Migration 0002 is unchanged.

### Custom rows

- `createCustomExercise` validates and inserts with `source = 'custom'`, `archived = 0`, and returns the new id. `updateCustomExercise` changes only rows with `source = 'custom'`; a seeded row is refused with `ExerciseNotCustomError`. Neither touches `archived`.
- Id: `custom-` plus 32 lower-case hex characters, from 16 bytes of the platform CSPRNG (`deviceCrypto.randomBytes`, via `@/platform`). Never `Math.random`. Seeded ids (for example `3_4_Sit-Up`) cannot collide with the prefix.
- Validation: name trimmed, 1 to 80 characters; category must be one of the seed's categories; primary muscles 1 to 10 entries, secondary 0 to 10; muscle and equipment entries trimmed, lower-cased and at most 40 characters (seed vocabulary or free text); equipment non-empty; instructions optional, at most 4000 characters. Lengths count code points. Errors (`ExerciseInputError`) name the field, never the value.
- Muscles and equipment are lower-cased because the seed vocabulary is lower-case, so a custom "Barbell" matches the picker's "barbell".

### For the UI later

- Create and edit screens call the write API with the input and show `ExerciseInputError` messages as they are. The edit screen must be hidden for seeded rows (`source !== 'custom'`).
- "Delete" is an archive action with a confirmation that says history is kept. An archived exercise in a past workout shows its name with an "archived" label.
- Pickers use `listExercises` or `searchExercises` only. A "show archived" list, if ever wanted, needs a new read function.

## Ticket: workout templates

A template is a named, ordered list of exercises, each with a target number of sets. This ticket adds the data and write API only (no UI).

### Schema: migration 0003

- `workout_templates` (`id` `tpl-` + 32 hex, `name`, `created_at`, `updated_at`), STRICT. `name` is CHECKed to 1 to 80 characters.
- `workout_template_exercises` (`template_id`, `position`, `exercise_id`, `target_sets`), STRICT. Primary key `(template_id, position)`. `position` is CHECKed to 0 to 49, which also caps the list at 50. `target_sets` is CHECKed to 1 to 20. `UNIQUE (template_id, exercise_id)` keeps an exercise from appearing twice. `template_id` cascades on delete; `exercise_id` references `exercises(id)` with no cascade.
- The app connection does not enable SQLite foreign keys, so `deleteTemplate` deletes the list rows itself, in the same transaction, and does not rely on the cascade.
- One migration, one transaction (the migration runner). Migrations 0001 and 0002 are unchanged.

### Limits and rules (`src/workouts/templates.ts`)

- Name: trimmed, 1 to 80 characters (code points). Empty or non-text names are refused.
- A list has at most 50 exercises. Target sets are whole numbers from 1 to 20. The same exercise may not appear twice.
- Every exercise must exist in `exercises` when it is added. Archived exercises are allowed.
- An empty list is allowed (a template can be cleared and refilled).
- `setTemplateExercises` replaces the whole list in one transaction. If anything is wrong, the old list stays.
- `getTemplate` returns each exercise with its current name and `archived` flag. An archived exercise is still listed, never removed.

### Deleting a template never touches logged workouts

- `deleteTemplate` hard-deletes the template and its list, because templates are not history. It does not change `exercises`.
- Workouts logged from a template must keep their own copy of the exercise list and target sets, so that deleting or editing the template never changes history. That copy is made when the workout is created, in the workout ticket that adds `workouts`, `workout_exercises` and `sets`. The rule is recorded here so that ticket follows it.

### Tests

- `src/__tests__/workouts-templates.test.ts`: create and validate, rename, the 50-exercise and duplicate limits, replacing and reordering, archived exercises, delete, and the database CHECK and UNIQUE constraints.
- `src/__tests__/workouts-migration.test.ts`: a fresh database, an upgrade from version 2 that leaves the library unchanged, and a failed migration that rolls back.

## Ticket: log sets

A workout is a session on a date. It has ordered exercises, and each exercise has ordered sets. Every set is saved the moment it is logged, so a crash loses nothing. This ticket adds the data and write API only (no UI): `src/workouts/logging.ts`, migration 0004.

### Schema: migration 0004

- `workouts` (`id` `wrk-` + 32 hex, `started_at`, `finished_at` nullable, `note` nullable and at most 500 characters, `created_at`), STRICT.
- `workout_exercises` (`id` `wrx-` + 32 hex, `workout_id`, `position`, `exercise_id`, `created_at`), STRICT. `UNIQUE (workout_id, position)`. The same exercise may appear twice, so there is no unique on the exercise. `exercise_id` references `exercises(id)` with no cascade.
- `workout_sets` (`id` `wrs-` + 32 hex, `workout_exercise_id`, `position`, `set_type`, `reps`, `weight_kg`, `entered_weight`, `entered_unit`, `duration_seconds`, `completed_at`, `created_at`), STRICT. `UNIQUE (workout_exercise_id, position)`.
- The database also enforces the set rules (a CHECK per set type, the weight and unit pairing, and the bounds), so a row the app could not write is refused even by other code.
- Cascades on `workout_id` and `workout_exercise_id` are declared, but the app connection does not enable foreign keys, so nothing relies on them.

### Set types and their values

| Type | Reps | Weight | Duration |
| --- | --- | --- | --- |
| `normal`, `warmup`, `dropset`, `failure`, `amrap` | required | required | not used |
| `bodyweight` | required | optional | not used |
| `timed` | not used | optional | required (seconds) |

- Types are stored as text, exactly these seven names. Any other value is refused.
- A field that is not used for the type must be left empty; a required field may not be empty.
- Reps: a whole number from 0 to 1000. Weight: a number from 0 to 1000 in the entered unit, with at most 2 decimals. Duration: a whole number of seconds from 0 to 86400.
- A weight needs a unit (`kg` or `lbs`). A unit without a weight is refused.
- The error messages name the field, never the value.

### Units

- Every weight is stored in kg in `weight_kg`. kg is stored as entered.
- lbs convert with 1 lb = 0.45359237 kg, rounded to 0.01 kg. A positive weight never rounds down to 0: it stores as 0.01 kg at least.
- The value and unit the user entered are kept in `entered_weight` and `entered_unit`, so the screen can show what was typed. Both are NULL when a set has no weight.

### Write API

- `startWorkout` (optional note; returns the id), `finishWorkout` (sets `finished_at` once; a finished workout is left alone), `addExerciseToWorkout` (the exercise must exist, archived is fine; the same exercise may be added again), `logSet` (validates, appends at the next position, writes in its own transaction, returns the id), `updateSet` (same checks; replaces the values and the type, keeps position and times).
- Reads: `getWorkout` (exercises in position order, each with its current name and `archived` flag, sets in position order) and `listWorkouts` (newest first, open and finished, no sets).
- Logging a set, or changing one, touches only that set. Other sets, the exercise and the workout are not changed.
- An open workout is listed and readable like any other. Nothing is held in memory, so the sets saved so far are there after a restart.

### The only hard delete

- `deleteSet` deletes one set. It is the only hard delete in workout logging. It does not renumber the other sets; their positions keep their order.
- No function deletes a workout or a workout exercise, and no function deletes an exercise. A test checks the exports of `src/workouts/logging.ts`.

### Tests

- `src/__tests__/workouts-logging.test.ts`: each set type's required, optional and forbidden fields; reps, weight and duration bounds and the 2-decimal rule; the lbs conversion and the kept entered value; saving, updating and deleting one set without touching the others; the same exercise twice in one workout; an archived exercise still shown; an open workout listed and readable; the database CHECK and UNIQUE constraints; the note limit; the exports.
- `src/__tests__/workouts-migration.test.ts`: migration 0004 on a fresh database, an upgrade from version 3 that leaves templates and the library unchanged, and a failed migration that rolls back.

## Ticket: prefill last set

When a set is started for an exercise, the app suggests the values from the last time that exercise was done, and offers "same as last time". This ticket adds the data queries and pure logic only (no UI): `src/workouts/history.ts`. No migration; it reads the workout tables from migration 0004 and writes through `logSet`'s validation.

### Which workout is "the most recent"

- The workout with the newest `started_at`. Ties go to `created_at`, then `id`.
- The creation time of the exercise entry (`workout_exercises.created_at`) is never used. An old workout that gained the exercise later is not recent.
- The workout being logged is never history: callers pass its id as `excludeWorkoutId`. `copyLastWorkoutSets` also always skips the entry's own workout.
- `before` (an ISO timestamp, optional) limits history to workouts started strictly earlier. It is not needed by the UI yet.
- Archived exercises have history like any other.

### `getLastSetsForExercise`

- Returns the sets of the most recent workout that has a working set (normal, failure or amrap) for the exercise, in entry position then set position, with the stored values (kg, entered value and unit, duration). Empty if there is none.
- Open and finished workouts both count. A workout whose entry for the exercise is still empty is skipped, so an empty entry never hides older history. The same rule applies to the prefill and the copy. Empty only if no workout has a working set for the exercise.

### `prefillForNextSet`

- Only workouts with a `normal`, `failure` or `amrap` set for the exercise count. A newer workout with only warm-ups or other types is skipped.
- Matching position: the set at `nextPosition` (0-based, the position the new set will take; defaults to 0) among the working sets (normal, failure, amrap) of the exercise in that workout, counted across its entries in order. Warm-ups and other types do not take an index. If there is no set at that index, the last working set is taken.
- The returned `setType` is the type of that historical set, so a type that is not in the history is never invented. It is always a working type (normal, failure or amrap).
- Units: `enteredWeight` and `enteredUnit` are returned as stored. Nothing is converted.

### `copyLastWorkoutSets` ("same as last time")

- Copies the sets from the same source as `getLastSetsForExercise` into the given entry, appended in order. Each set goes through `validateSet`, the function `logSet` uses, and is written with the same insert (`appendValidatedSet`, exported from `logging.ts`). No rule is written twice.
- One transaction: a refused set rolls back the whole copy and nothing is added. The error is the `WorkoutInputError` from `validateSet`.
- Copied sets get `completed_at` = the call time (`now` option). Returns the number of sets copied (0 when there is no source).
- Units are kept: the entered value and unit are copied, and kg is derived the same way as for a typed set.

### Tests

- `src/__tests__/workouts-history.test.ts`: no history (null, empty list, nothing copied); the newest workout wins over the newest exercise row; the current workout is excluded and an empty entry in it hides older history only when it is not excluded; `before`; archived exercises keep history; the sets are in position order; the suggestion takes the matching position, the last set past the end, and rejects a negative position; a newer workout with only warm-ups is skipped; the set type is the one in history; lbs stay lbs; copy adds the sets in order with the call time; copy keeps the units; copy is all-or-nothing (a stored row the database accepts but `validateSet` refuses); the source is never the entry's own workout.

## Ticket: supersets

A superset groups two or more consecutive exercise entries of one workout that are done back to back. This ticket adds the data and the API only (no UI): migration 0005 and `src/workouts/supersets.ts`.

### Schema: migration 0005

- One column: `workout_exercises.superset_group INTEGER`, nullable, `CHECK (superset_group IS NULL OR superset_group >= 1)`. NULL means the entry is in no superset. Existing rows get NULL.
- The table is otherwise unchanged. Migrations 0001 to 0004 are not edited.

### Rules (`setSuperset`)

- 2 to 6 entries, each named once, all from the same workout. Anything else is refused: a `WorkoutInputError` for bad input, `WorkoutExerciseNotFoundError` or `WorkoutNotFoundError` for an unknown id.
- No entry may already be in a group. Such an entry is refused, never moved.
- The entries must occupy a run of consecutive positions with no other entry between them.
- The group takes that run. It is laid out in the order the ids are given, starting at the lowest position of the run. Entries outside the run do not move.
- The group id is per workout: MAX(`superset_group`) + 1 in that workout, read inside the transaction. The first group of a workout is 1. A cleared id can come back once it is the highest one.
- One transaction: a refused call changes nothing.

### Clearing and listing

- `clearSuperset(sql, workoutId, groupId)` sets the column to NULL on all entries of the group. Positions are kept. An unknown group id changes nothing, and clearing twice is a no-op.
- `listSupersetGroups(sql, workoutId)` returns `[{ group, workoutExerciseIds }]`, groups in the position order of their first entry, entries in position order.
- `getWorkout` returns `supersetGroup` (number or null) on each exercise. No other field changed.

### A group is a label

- Supersets never change a set, an exercise or a workout. No function here deletes anything, and the export test in `workouts-logging.test.ts` still holds: the only hard delete is `deleteSet`.
- Moving positions inside a run is the only write to existing rows besides the group column. It touches no set.

### Tests

- `src/__tests__/workouts-supersets.test.ts`: groups of two and three (with the given order); refused with one entry, seven entries, a duplicate, another workout's entry, an entry already in a group, non-consecutive entries and unknown ids; clear keeps sets and positions and leaves other groups alone; the next id after a second group and after a clear; ids are per workout; `getWorkout` shows the group.
- `src/__tests__/workouts-migration.test.ts`: migration 0005 on a fresh database (column, NULL default, CHECK), an upgrade from version 4 that leaves entries and sets unchanged, and a failed migration that rolls back.

## Ticket: PRs and progress

Data and pure logic only (`src/workouts/records.ts`); no UI and no schema change. Nothing is stored:
each call reads the sets again. Tests: `src/__tests__/workouts-records.test.ts`. Sets in unfinished workouts count: a logged set is a logged set, so a record or a point can change while a workout is still open. `since` rejects a date that does not exist (such as 2026-02-31).

### Working sets

- Only `normal`, `failure` and `amrap` count (`WORKING_SET_TYPES`). Warm-ups and dropsets never count, for
  records or for series points. Bodyweight and timed sets are not working sets, so they never give a weight
  record. A bodyweight set's reps are not a most-reps record either.
- A workout counts for a series only if it has a working set for the exercise.

### Formula and rounding

- Estimated 1RM (Epley): `weight_kg * (1 + reps / 30)`, for 1 to 12 reps only. Sets with more reps are skipped
  for the 1RM only; they still count for heaviest and most reps. Example: 100 kg x 5 gives 116.67.
- Estimated 1RM and volume (`sum of weight_kg * reps`) are rounded with `Math.round(x * 100) / 100`. Weights
  (heaviest, top weight) are returned as stored, kg, never converted and never rounded.
- A set with no weight adds 0 to volume. The schema refuses a working set without a weight, so this only
  guards the formula.

### Tie rule

- A tie keeps the set logged first: earlier `created_at`, then smaller `id`. The 1RM is compared after rounding,
  because the rounded value is the one returned.

### Records and series

- `getPersonalRecords(sql, exerciseId)` returns `{ heaviest, mostReps, bestEstimated1Rm }`, each `null` or
  `{ value, setId, workoutId, startedAt, reps, weightKg }`. `startedAt` is the workout's `started_at`.
- `getProgressSeries(sql, exerciseId, { metric, since })` returns `{ workoutId, date, value }` per workout,
  oldest `started_at` first. Metrics: `best1Rm` (best estimate in that workout), `topWeight` (heaviest
  working-set weight), `volume`. A workout where the metric cannot be computed has no point.
- Archived exercises have records and series like any other.

### The `since` option

- Only the series takes `since`. It is an ISO 8601 timestamp (with a time and an offset or `Z`). Anything else
  throws `WorkoutInputError`, the same as `before` in `history.ts`, which also refuses a value that is not a date.
- Workouts are kept when `started_at` is at or after `since`, compared as instants (milliseconds), not strings,
  so `…10:00:00Z` and `…10:00:00.000Z` are the same cut-off.

## Ticket: copy workout

Copies a whole workout from a previous day into a new workout. Data and API only (`copyWorkout` in
`src/workouts/copy-workout.ts`); no schema change and no UI. Tests: `src/__tests__/workouts-copy-workout.test.ts`.

### The copy is a new workout, not an edit

- `copyWorkout(sql, sourceWorkoutId, { now?, randomBytes? })` creates a new workout started at `now` (default: the
  current time). It never changes the source: no row of the source workout, entry or set is written.
- The new workout is open (`finished_at` NULL) and has `note` NULL, even when the source is finished or has a note.
  The source's `started_at`, `finished_at` and the times of its sets and entries are not copied.
- Returns `{ workoutId, exerciseCount, setCount }`.

### What is copied

- Every entry of the source, in the source's entry order, with the same `exercise_id`. Entries get positions 0, 1, 2, ...
  The same exercise may appear twice, as in the source.
- Archived exercises are copied as they are. The exercise is not changed and is not an error.
- Every set of each entry, in order. Each set goes through `validateSet` and is written with `appendValidatedSet`, the
  same path as `logSet`. Set type, reps, entered weight, entered unit and duration are carried over with the same
  values. kg is derived from the entered value the same way as for a typed set (lbs 100 gives 45.36 kg; kg stays as entered).
  Copied sets get `completed_at` = `created_at` = `now`.

### Superset groups

- Entries that share a group in the source share a new group in the copy. New group ids are 1, 2, ... in order of first
  appearance in the entry order. The source's group ids are not kept, so a copy of a workout whose group 2 was first
  gets group 1 there.
- The group column is written directly in the same transaction (`superset_group` on the new entry). The rules of
  `setSuperset` are not re-run: the copy keeps the source order, and the source's groups are already contiguous, so the
  copy's groups are too.

### One transaction, all or nothing

- Everything runs in one `sql.transaction`. If any set of the source fails `validateSet`, the error is thrown
  (`WorkoutInputError`) and nothing is created: not the workout row, not an entry, not a set.
- A source id that does not exist throws `WorkoutNotFoundError` (the existing error from `logging.ts`) and writes nothing.

### Reuse

- Validation and insert are the same functions as `logSet` (`validateSet`, `appendValidatedSet`). The id helpers
  `newWorkoutId` and `newWorkoutExerciseId` are exported from `logging.ts` next to `newSetId`, so the copy uses the same
  id format.

## Ticket: rest timer

Pure state machine in `src/workouts/restTimer.ts`, with no UI, no schema change and no native module. Tests: `src/__tests__/workouts-rest-timer.test.ts`. The module imports no device module and reads no clock: every function takes `nowMs` (ms since epoch), so a wall-clock change only matters if the caller passes a different `nowMs`.

### In memory only

- The timer is not persisted. An app restart loses it. Persistence is not part of this ticket.
- The UI (later) must keep the end instant (`endsAt`), not a counter that ticks down. A backgrounded app then catches up: on return, `remainingSeconds(state, Date.now())` is correct without any timer having run.

### Bounds

- `startRest`: a whole number of seconds from 5 to 1800. Anything else (4, 1801, 60.5, NaN) throws `RestTimerInputError`.
- `extendRest(state, seconds, nowMs)`: adds a whole number from 1 to 600 seconds. A total above 1800 is refused. The extension counts from the original end, not from `nowMs`. A rest that has already finished at `nowMs` is refused, so the record never claims time that was not given.
- `extendRest` refuses a skipped rest. `skipRest` is final.
- `nowMs` must be a finite number, or the call throws `RestTimerInputError`.

### Defaults

| Set type | Default seconds |
| --- | --- |
| `warmup` | 60 |
| `dropset` | 30 |
| `bodyweight` | 90 |
| `timed` | 60 |
| `normal` | 120 |
| `failure` | 180 |
| `amrap` | 180 |

The defaults are a table (`REST_DEFAULT_SECONDS`). The caller may override them with any value within the bounds. The set type names come from `SET_TYPES` in `logging.ts` (type import only).

### Functions

- `remainingSeconds`: whole seconds left, rounded up, never below 0.
- `isFinished`: true when remaining is 0, including exactly at `endsAt`.
- `skipRest`: returns a state with `skipped: true`, so remaining is 0 at every `nowMs`, even before `startedAt`. `endsAt` is not changed.

## Ticket: rest timer UI

The screen part of the rest timer. The state machine (`src/workouts/restTimer.ts`, above) stays the source of truth; this ticket adds the countdown, the buttons and the vibration.

### Behaviour

- **Default 90 s.** One value for every set (`REST_UI_DEFAULT_SECONDS` in `src/workouts/rest-timer-view.ts`). A per-exercise rest setting is not part of this ticket.
- **Auto-start.** A rest starts when the parent changes `startSignal` on `RestTimer` (`src/components/rest-timer.tsx`). The parent adds 1 after each completed working set. The first value seen does not start a rest.
- **Countdown.** Shows `mm:ss`, rounded up, from `remainingSeconds`. The display re-renders once a second while the rest runs; the interval stops when the rest finishes and on unmount. The end instant is kept, not a counter, so a backgrounded app catches up on return.
- **+15 s** calls `extendRest` with 15 seconds. It is disabled when the total would pass 1800 s, and it does nothing once the rest has finished or was skipped (the state machine refuses both).
- **Skip** ends the rest at once and shows `Rest over`. A skipped rest does not vibrate: the user ended it.
- **Finished** shows `Rest over` until the next set starts a new rest.

### Vibration only

- When a rest runs out on its own, the device vibrates **once** (one 400 ms pulse). Nothing else plays: no sound, no notification.
- The device call goes through the platform layer: `src/platform/vibration.ts` (interface), `vibration.device.ts` (React Native's built-in `Vibration` API, no new dependency) and `vibration.device.web.ts` (web: rejects with `PlatformUnavailableError`, which the timer ignores). Screens never import `Vibration` directly.
- The vibration fires once per rest: the hook remembers which rest already fired.

### Structure

- `src/workouts/rest-timer-view.ts`: pure. `formatCountdown` (mm:ss) and `restView` (idle, running or finished text, and whether +15 s is allowed). No React, no device modules.
- `src/hooks/use-rest-timer.ts`: holds the state in component state, takes an injected clock (`now`, default `Date.now`), and calls `onFinished` once per rest.
- `src/components/rest-timer.tsx`: the countdown row with its buttons. Vibrates through `@/platform`.
- No network, no storage, and no set data is logged or sent.

### Deferred

- **Lock-screen notifications and background timing are deferred.** No notification, no background service, no foreground service. The timer only runs while the app is open. A later ticket decides whether a rest should notify when the app is in the background.

### Not wired yet

- The workout logging screen does not exist yet: the Gym tab is still a placeholder (`src/app/index.tsx`), and `logSet` in `src/workouts/logging.ts` has no UI caller. `RestTimer` is therefore not mounted anywhere. The logging ticket must mount it below the set list and bump `startSignal` after a working set is saved.

Tests: `src/__tests__/workouts-rest-timer-view.test.ts` (formatting and the text mapping), `src/__tests__/rest-timer-ui.test.tsx` (countdown, skip, +15 s, one vibration, interval cleanup) and `src/__tests__/platform-vibration.test.ts` (the platform wrapper).

## Ticket: kg/lbs units

### Stored truth is kg

- Every weight is stored in kg in `weight_kg`. Nothing in the database changes for this ticket: no migration, no new column.
- The unit the user typed is kept per set in `entered_unit`, with the value in `entered_weight`. A set logged in lbs keeps `lbs` as its entered unit, even though its stored value is kg.
- A value entered in lbs is stored in kg. The conversion is `toKilograms` (`src/workouts/units.ts`, re-exported by `logging.ts`), with 1 lb = 0.45359237 kg, rounded to 0.01 kg. A positive weight never rounds down to 0: it stores as 0.01 kg at least. Display uses `displayWeight`, which rounds to 2 decimals and never changes what is stored.

### Display preference

- `weightUnit` is `'kg'` or `'lbs'`, default `'kg'`. It only changes how a stored kg value is shown.
- `displayWeight(kg, unit)`: kg is shown as stored, rounded to 2 decimals. lbs is `kgToLbs(kg)`, rounded to 2 decimals. There is no plate rounding.
- The display rounding is for display only. It is never written back to storage.
- Switching the preference never changes stored data. A set reads back with the same `weight_kg`, `entered_weight` and `entered_unit` after any number of switches.

### Conversion constant

- Storage: 1 lb = 0.45359237 kg (`LB_IN_KG`, exact by definition).
- Display: 1 kg = 2.20462262 lb (`LB_PER_KG`), which is 1 / 0.45359237 truncated to 8 decimals.

### Device-local preference

- The preference is stored in `app_meta` under the key `weight_unit` (`src/workouts/units-preference.ts`). It is not synced between devices. It is included in encrypted whole-database backups and is restored with them, so a restore onto another phone carries the unit over.
- A missing row, or any stored value other than `kg` or `lbs`, reads as `kg`. Nothing is rewritten on read.
- Setting any other value throws `WorkoutInputError` and writes nothing.

### Tests

- `src/__tests__/workouts-units.test.ts`: default, round trip, invalid stored value, refused write, conversions, display for both units, and a set that stays the same across preference switches.

## Ticket: delete a whole workout

- **The user approved it.** Deleting a whole logged workout is the only new hard delete of logged data. It is the user's own data, chosen by the user, so it is allowed.
- **It needs `confirm: true`.** `deleteWorkout(sql, workoutId, { confirm })` in `src/workouts/workout-delete.ts` refuses any other value (missing, `false`, `'yes'`, `1`) with `WorkoutInputError` and changes nothing. There is no UI in this ticket.
- **It deletes only the workout, its entries and its sets.** In one transaction, in this order: the sets (`workout_sets` of the workout's entries), then the entries (`workout_exercises`), then the workout row. The order is explicit because the app connection does not enable SQLite foreign keys, so the schema cascades do not run.
- **Exercises are never deleted.** Exercises the workout referenced stay as they are, archived or not. Other workouts, templates and their superset groups are untouched. A superset group belongs to its workout's entries, so it goes with them.
- **Unknown id:** `WorkoutNotFoundError` (in `src/workouts/errors.ts`, re-exported from `logging.ts`), nothing changes.
- **Result:** `{ workoutId, exerciseEntriesDeleted, setsDeleted }`, with the counts read inside the transaction.
- **Second hard delete of logged data.** `deleteSet` (in `logging.ts`) is the first. The export test in `src/__tests__/workouts-logging.test.ts` still pins `deleteSet` as the only delete exported from `logging.ts`. `deleteWorkout` is not exported from `logging.ts`; import it from `./workout-delete`.
- **Device-free.** The module imports only a type from `@/db` and `./errors`. `src/__tests__/workouts-delete-device-free.test.ts` loads it with `@/platform` mocked to throw.
- **Tests:** `src/__tests__/workouts-delete.test.ts` (confirmation refusals, counts, exercises and archived exercises unchanged, other workouts and superset groups, unknown id, rollback on a mid-way failure, records no longer include the deleted workout).

## Ticket: history and editing

Data and API only; no UI and no schema change. Code: `src/workouts/workout-list.ts` (`listWorkoutHistory`),
`src/workouts/workout-edit.ts` (`editWorkout`), `src/workouts/instants.ts` (`toIsoInstant`), and set edits
through the existing `updateSet` in `src/workouts/logging.ts`. Tests: `src/__tests__/workouts-history-list.test.ts`,
`src/__tests__/workouts-edit.test.ts`.

### Ordering

- The list is newest first by `started_at` as an instant, then `created_at`, then `id`, all descending. Two
  workouts with the same start instant but different offset text (`+01:00` and `Z`) tie, and `created_at`
  decides. `listWorkouts` in `logging.ts` is unchanged and still orders by the text of `started_at`.

### Instants for `from` and `to`

- Both are ISO timestamps with a date, a time and a `Z` or `±hh:mm` offset. They are checked by the same
  pattern and calendar check as `parseSince` in `records.ts` (2026-02-31 is refused), then normalised with
  `toISOString`. A refused value throws `WorkoutInputError`.
- Both bounds are inclusive: a workout is listed when `from <= startedAt <= to`.
- The comparison uses `julianday()` on both sides, so stored text in `+01:00` form is compared by its instant too.

### Paging

- `limit` is a whole number from 1 to 100 (default 20). `offset` is a whole number, 0 or more. Anything else is refused.
- The query reads one row more than the limit. `nextOffset` is `offset + limit` when that extra row exists, and null
  otherwise, so the last page returns null.
- Each item has the counts (`exerciseCount`, `setCount`) and the exercise names in entry order, read from
  `exercises` at call time (a renamed exercise shows its new name). Archived exercises carry `archived: true`.

### Editing a workout

- `editWorkout` changes only the fields that are given. `note` is checked by `validateNote` (trimmed, at most 500
  code points, empty or null stores NULL). `startedAt` and `finishedAt` are checked and normalised like `from` and `to`.
- `finishedAt: null` reopens a workout. Setting `finishedAt` on an open workout finishes it.
- The finish time may not be before the start time. The rule is checked on the pair as it will be after the
  edit, so moving the start past an existing finish time is refused as well. A finish equal to the start is allowed.
- Each call runs in one transaction. A refused edit writes nothing. An unknown id throws `WorkoutNotFoundError`.
- Nothing is deleted. Sets are changed with `updateSet`, which keeps `position`, `completed_at`, `created_at`
  and the entry, so a set keeps its place and its superset group. It was checked against that behaviour and not changed.

### Deleting a whole workout was left out of this ticket

- This ticket did not include a workout delete. The user later approved it, and it is built in the "Ticket: delete a whole workout" section below.

## Ticket: custom foods

Data and API only, no screen. The user adds a food that is not in the bundled databases, with its values per 100 g.

### Schema: migration 0006

- `custom_foods` (STRICT): `id` TEXT primary key; `name` TEXT NOT NULL with `length(name) BETWEEN 1 AND 80`; `barcode` TEXT with NULL or exactly 14 ASCII digits; `kcal`, `protein_g`, `carbs_g`, `fat_g`, `fibre_g` REAL; `archived` INTEGER NOT NULL DEFAULT 0 with `IN (0, 1)`; `created_at` and `updated_at` TEXT NOT NULL.
- Unique index `custom_foods_barcode` on `barcode` WHERE `barcode IS NOT NULL`. Foods without a barcode do not clash; two foods cannot share a code, archived ones included.
- Migration 0001 to 0005 are unchanged. The migration is in one transaction with `PRAGMA user_version = 6` (`migrate.ts`). `workouts-migration.test.ts` no longer asserts that version 5 is the latest.

### NULL means "not given", never zero

- Each nutrient column is nullable. NULL is a label that does not state the value, so the coverage rule can say "not known" instead of counting it as zero. An explicit 0 is stored as 0 and is different.
- On create, an omitted nutrient is NULL. On update, an omitted field is left unchanged and `null` clears it back to "not given".

### Value rules (per 100 g)

- Name: trimmed, 1 to 80 code points (emoji count once), no NUL character anywhere in the input, not empty.
- Each of protein, carbs, fat and fibre: a finite number from 0 to 1000 (grams), at most 2 decimals. NaN, infinity and strings are refused.
- kcal: a whole number from 0 to 900. A fraction is refused.
- Macro sum: protein + carbs + fat + fibre must not exceed 100 g per 100 g. The sum is done in hundredths of a gram, so float error cannot flip it, and it uses the stored values for the fields an update does not give. kcal is not part of the sum.
- A refused value throws `CustomFoodInputError` with a message that names the field. Nothing is written when any rule fails.

### Barcode rules

- Any form that `classifyBarcode` accepts (8, 12, 13 or 14 digits, outer whitespace stripped) is stored as GTIN-14. Wrong length, letters or a bad check digit are refused as invalid.
- A restricted code (GS1 prefixes 02, 04, 20 to 29, or an EAN-8 starting 0 or 2) is refused with a message that says it is an in-store, weighed or priced item. It is never saved as a product barcode.
- `classifyBarcode` is used instead of `normaliseGtin14` because `normaliseGtin14` returns null for both invalid and restricted codes, and the two need different messages.
- A barcode used by another custom food, archived or not, is refused. The check is done in code first, and the unique index catches a race.
- The empty string is refused as invalid. To clear a barcode, pass `null`.

### Ids and the random source

- Id: `cf-` plus 32 lower-case hex characters from 16 random bytes. The bytes come from the caller (`createCustomFood` takes `randomBytes`); no caller exists yet, and the ticket that wires it must pass `deviceCrypto.randomBytes`, so `src/food/custom-foods.ts` does not import `@/platform` and stays device-free. The app passes `deviceCrypto.randomBytes`, the same CSPRNG the custom exercises use. A test loads the module with `@/platform` mocked to throw.

### Archive instead of delete

- Foods are archived with `archiveCustomFood` and shown again with `unarchiveCustomFood`. `listCustomFoods` leaves archived foods out unless `includeArchived` is true. `getCustomFood` returns an archived food too.
- There is no delete function. `foods-custom.test.ts` checks the exports of the module and fails if one with a destructive name appears.

### Kept apart from NEVO and Open Food Facts

- Custom foods live only in `custom_foods`. This ticket never reads the bundled NEVO or Open Food Facts data, never copies rows into it and never merges the two. A custom barcode that also exists in Open Food Facts is not detected here; a later ticket decides how search and scanning combine them.

### Tests

- `foods-custom.test.ts`: create and read back, name bounds, nutrient and kcal bounds, macro sum, NULL versus zero, barcode normalisation, restricted and invalid codes, duplicate barcode (also against archived foods), update (only the given fields, a bad value writes nothing), archive and unarchive, no delete export.
- `foods-migration.test.ts`: fresh install (columns, STRICT, index, CHECKs), upgrade from version 5 with exercises and workouts unchanged, rollback on a failing statement.
- `foods-device-free.test.ts`: the module loads with `@/platform` mocked to throw.

## Ticket: food diary

Data and API only, no screen. The user logs a food on a day in grams. Code: `src/food/diary.ts`. Schema: migration 0007.

### Schema: migration 0007

- `food_diary_entries` (STRICT): `id` TEXT primary key (`fd-` plus 32 hex); `day` TEXT as YYYY-MM-DD, checked by a GLOB in the table; `food_id` TEXT; `food_source` TEXT with `IN ('custom')`; `grams` REAL with `> 0 AND <= 5000`; `portion_label` TEXT NULL with at most 40 characters; `created_at` TEXT.
- Index `food_diary_entries_day` on `day`.
- No foreign key. The app does not enable SQLite foreign keys, and a food is never deleted, so the reference cannot dangle. Nothing about the food is copied into an entry; name and values are read from the food table when the diary is read.
- Migrations 0001 to 0006 are unchanged.

### Calendar day

- `day` is the local calendar day as YYYY-MM-DD. A value must be a real calendar date: 2026-02-31 is refused with "Day must be a real calendar date". The check is a `Date` round trip like the one in `records.ts`, written with `setUTCFullYear` so years 0 to 99 are not read as 1900 to 1999, written again here because `records.ts` imports the workout logging module and with it the device platform.
- Creation time is a UTC timestamp, as for the other logs. The time-zone rule for late-night entries is not part of this ticket.

### Foods and sources

- An entry points at a food by `food_id` and `food_source`. Only `custom` exists. The lookup is a switch on the source, so a later source adds one case there. The `CHECK` on `food_source` cannot be widened in place in SQLite, so a second source needs a migration that rebuilds the table.
- An archived food cannot get a new entry and cannot be copied. An entry of a food archived later still reads, edits and deletes.

### NULL means "not given", never zero

- An entry's value is the food's value per 100 g times grams over 100. If the food gives no value (NULL), the entry's value is NULL. Nothing is counted as zero.
- A day total is NULL when any entry of the day contributes NULL for that nutrient. Each total also carries `entriesWithValue`, the count of entries that have the value. A day with entries and no value for a nutrient shows total NULL and count 0, for example.
- An empty day has totals of 0 with count 0: no entry exists that could be unknown.
- The day status difference is NULL when the total is NULL or no goal is set.

### Rounding

- Entry values and totals are rounded to one decimal with `Math.round(x * 10) / 10` for display only. Totals are summed from the unrounded values, then rounded. Stored grams and food values are not changed.

### Calorie goal: stored in `app_meta`

- The goal is stored as the `app_meta` row `kcal_goal`, not in a new table. It is one device-local value, and `app_meta` already holds the weight unit preference (`units-preference.ts`), so the same access pattern works with no extra schema.
- Accepted: a whole number from 500 to 10000. `null` clears it (the row is deleted), so an unset goal reads as null. Anything else is refused with a message, and the old goal stays.

### Copy a day

- `copyDay` copies every entry of the source day into the target day as new entries, in the source's creation order, with the same food, grams and portion label. Each copy gets a new id and the time of the copy as `created_at`.
- It is one transaction. Every food of the source day is checked before the first insert. An archived food refuses the whole copy with a message that names it; a missing food is refused with its id. Nothing is written.
- The source day is not changed. The source day equal to the target day is refused. Entries already on the target day are kept, and the copies are added after them.

### Deleting an entry

- `deleteEntry` deletes one diary entry. This is the user's own choice, the same kind of delete as `deleteSet`. It never deletes or changes a food. The module exports no function that deletes a food.
- `updateEntry` changes grams and/or the portion label. An omitted field is left as it is; `portionLabel: null` clears it.

### Tests

- `foods-diary.test.ts`: logging (scaling, NULL, sums, calendar day, grams bounds and decimals, archived and missing food, portion label), list order and display rounding, update and delete (one entry only, the food stays), copy (order, source unchanged, refusal writes nothing), calorie goal (bounds, clear, storage key), day status with unknown totals, and no food-delete export.
- `foods-diary-migration.test.ts`: fresh install (columns, STRICT, index, CHECKs), upgrade from version 6 with foods and app_meta unchanged, rollback on a failing statement.
- `foods-diary-device-free.test.ts`: the module loads with `@/platform` mocked to throw.

## Ticket: meal presets

Data and API only, no screen. A meal preset is a named list of foods that the user logs to a day in one tap. Code: `src/food/presets.ts`. Schema: migration 0008.

### Schema: migration 0008

- `meal_presets` (STRICT): `id` TEXT primary key (`mp-` plus 32 hex); `name` TEXT with `length(name)` between 1 and 80; `archived` INTEGER 0 or 1, default 0; `created_at` and `updated_at` TEXT.
- `meal_preset_items` (STRICT): `id` TEXT primary key (`mpi-` plus 32 hex); `preset_id` TEXT; `position` INTEGER from 0 to 49; `food_id` TEXT; `food_source` TEXT with `IN ('custom')`; `grams` REAL with `> 0 AND <= 5000`; `portion_label` TEXT NULL with at most 40 characters; `UNIQUE (preset_id, position)`.
- No foreign keys, as for the diary: the app does not enable them, and neither a food nor a preset row is ever deleted.
- Migrations 0001 to 0007 are unchanged.

### Rules

- Name: trimmed, 1 to 80 characters, no NUL. Empty after trimming is refused.
- Items: 1 to 50 per preset. Each item is `{ foodId, grams, portionLabel? }`. Grams and portion label use the diary's rules (`checkGrams`, `checkPortionLabel`, exported from `diary.ts` and reused here, not copied). A refused item names its position (`Item 3: ...`).
- Foods: every item must be a custom food that exists and is not archived. This is checked when a preset is created, when its items are replaced, and when it is logged. An archived or missing food refuses the whole change and names the food (for a missing one, its id). Nothing is written.
- Replacing items (`setPresetItems`) deletes the old list and writes the new one in one transaction, with positions 0 to n-1. A refused list keeps the old items. The name is not changed.
- Renaming (`renamePreset`) changes only the name and `updated_at`.
- Unknown preset id: `MealPresetNotFoundError`, naming the id, for every change.
- Ordering in `listPresets`: by name, case-insensitive, then id. This matches the custom food list.

### Archive is the only removal

- There is no delete function (a test checks the exports). `archivePreset` hides a preset from `listPresets` by default. `unarchivePreset` shows it again.
- An archived preset cannot be logged (`MealPresetArchivedError`, nothing written). It can still be renamed and have its items replaced.

### Logging a preset

- `logPreset(sql, presetId, day, options)` writes one diary entry per item, in item order, with the item's food, grams and portion label. It is one transaction.
- The entries are written through the same insert rules as `logFood` (the shared `insertEntry` in `diary.ts`) and the same day rule: the day must be a real calendar date.
- It appends. Entries already on the day are kept, and the new ones come after them, as with `copyDay`.
- Logging the same preset twice writes the entries twice. Nothing is deduplicated; that is the intended behaviour, and a test documents it.
- Every food is checked before the first entry is written. An archived or missing food refuses the whole log, names the food, and writes nothing.
- Logging does not change the preset: its name, items and `updated_at` stay the same. Later edits to the preset do not change entries already logged, because an entry is a copy of the item's food, grams and label at logging time.
- Returns the number of entries written.

### Tests

- `foods-presets.test.ts`: create and read back in order, name and item bounds, grams and label refusals, an archived food in the list (refused, nothing written), archiving a food later (log refused with the food named), entries in item order with appending to a day that already has entries, logging twice doubles the entries, rename and replace change only what they name, a refused replace keeps the old items, archive hides and blocks logging, unknown ids, and no delete export.
- `foods-presets-migration.test.ts`: fresh install (columns, STRICT, CHECKs, the position key), upgrade from version 7 with foods, diary entries and app_meta unchanged, rollback on a failing statement.
- `foods-presets-device-free.test.ts`: the module loads with `@/platform` mocked to throw.

## Ticket: no cloud backup or device transfer

### Decision

- **Our own config plugin, [`plugins/with-no-backup.js`](../plugins/with-no-backup.js), replaces expo-secure-store's backup rules.** It is modeled on `with-no-internet-release.js`: plain CommonJS, idempotent, a "Generated by" marker, and it refuses to overwrite a file without that marker. Both ownership checks run before anything is written, so one foreign file leaves the other untouched too. During prebuild it
  - sets `android:allowBackup="false"` on `<application>` with a `withAndroidManifest` mod, and also sets `config.android.allowBackup = false`, so Expo's own `withAllowBackup` writes the same value;
  - points `android:fullBackupContent` at `@xml/no_backup_rules` (Android ≤ 11) and `android:dataExtractionRules` at `@xml/no_data_extraction_rules` (Android 12+);
  - writes those two files to `android/app/src/main/res/xml/` with a `withDangerousMod`.
- **Both files exclude every domain with `path="."`:** `root`, `file`, `database`, `sharedpref`, `external`, `device_root`, `device_file`, `device_database`, `device_sharedpref` (there is no `device_external`). The extraction rules do this in `<cloud-backup>` and in `<device-transfer>`. There is no `<include>`, so nothing is backed up by default either.
- **Why both `allowBackup="false"` and the rules (the redundancy is on purpose).** `allowBackup="false"` turns off cloud backup and `adb backup` on every Android version. But on Android 12+ an app that targets API 31 or higher still takes part in device-to-device transfer when `allowBackup` is false; only `dataExtractionRules` can exclude its files there. The `fullBackupContent` rules do nothing while `allowBackup` is false; they are there so that turning `allowBackup` back on by mistake still backs up nothing on Android ≤ 11.
- **`app.json`: `expo-secure-store` now has `configureAndroidBackup: false`, and `android.allowBackup: false` is set explicitly.** With `false`, its plugin only deletes `fullBackupContent`/`dataExtractionRules` when they still point at its own `@xml/secure_store_*` files, and returns. Our values point elsewhere, so it leaves them alone (checked in its source, `plugin/build/withSecureStore.js`, and by the guard, which runs both plugins). Mods run in reverse registration order, so secure-store's mod (listed after ours) runs first in any case. Its two XML files still ship inside the library's AAR resources, but nothing references them.
- **The plugin replaces any other value and warns.** Expo's default `allowBackup="true"` is replaced silently; any other `fullBackupContent`, `dataExtractionRules` or `allowBackup` value is replaced with a `[with-no-backup] replaced …` warning in the prebuild output, so a conflicting plugin is visible but cannot win.
- **Guard: `scripts/check-no-backup.js` (`make no-backup`, `npm run check:no-backup`, part of `make check` and `npm run check`).** Like `check-release-manifest.js` it needs no SDK. It fails unless `app.json` is the config, registers the plugin, sets `android.allowBackup: false`, and gives `expo-secure-store` `configureAndroidBackup: false` (missing options count as `true`, its default). It then runs the backup-related plugins from `app.json` in order against a template manifest with `allowBackup="true"` and the secure-store refs and checks the three attributes, and runs the dangerous mod in a temp folder and checks both XML files (well-formed, no `<include>`, all nine domains in each section, one `<cloud-backup>` and one `<device-transfer>`, nothing else written, second run unchanged). The domain list is hard-coded in the guard, so shrinking the plugin's list fails it.
- **`xmlStructureProblem` in `check-release-manifest.js` got an optional root-name parameter** (default `manifest`), so the new guard reuses it instead of copying it.
- **iOS is not covered.** iOS backup (excluding the database from iCloud/iTunes backups with `isExcludedFromBackup`) is for the iOS ticket. The Keychain item is already `WHEN_UNLOCKED_THIS_DEVICE_ONLY` (ticket 4).

### Alternatives

- **Keep expo-secure-store's rules and add our own excludes.** Rejected: its files are generated by another package, use `<include domain="sharedpref">`, and cannot be extended without editing them; two plugins writing the same attributes would fight.
- **Only `android:allowBackup="false"`.** Rejected: Android 12+ ignores it for device-to-device transfer.
- **Only `dataExtractionRules` with `allowBackup` left `true`.** Rejected: Android ≤ 11 and `adb backup` would then use `fullBackupContent` only, and one switch that turns everything off is easier to review.
- **Write the XML into `app.json`-referenced files kept in the repo (for example `assets/xml/`) and copy them.** Rejected: generating them from one domain list in the plugin keeps the two files and the guard in step.

### Tests

- `plugins/with-no-backup.test.js`: both XML builders (well-formed, marker, one exclude per domain, no include, deterministic), `writeBackupRules` (fresh, idempotent, stale marked file, CRLF copy, foreign file in either place throws and writes nothing, nothing outside `res/xml`), `setNoBackup` (bare app, Expo default replaced silently, secure-store refs replaced with warnings, idempotent, no `<application>` throws) and the plugin export (mods registered, no iOS mod, `android.allowBackup` forced to false).
- `scripts/check-no-backup.test.js`: `appJsonProblems` (real and minimal app.json, plugin missing, `allowBackup` true/missing/string, secure-store without options or with `true`), the plugin chain with the real `expo-secure-store` plugin (ours wins in either order, secure-store with `false` leaves our values alone and removes only its own), every missing domain, includes, comments, narrower paths, wrong roots, missing or duplicated sections, the CLI, and `main()` with stub plugins (no-op manifest mod, dropped domain, nothing written, extra file, not idempotent, temp-dir cleanup).
