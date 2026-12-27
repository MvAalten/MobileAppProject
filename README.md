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
| `make check` | Lint + typecheck + tests + deps + release-manifest: run before every commit |
| `make lint` | ESLint for the app, ruff for `tools/` |
| `make format` | ruff autofix + format for Python |
| `make typecheck` | `tsc --noEmit` |
| `make test` | All tests: `test-py` (pytest for `tools/`), `test-deps` (`node --test` for `scripts/check-deps.js`), `test-release-manifest` (`node --test` for the no-network plugin and its guard), `test-js` (Jest for the app in `src/`) |
| `make test-py` / `make test-deps` / `make test-release-manifest` / `make test-js` | Run one of the four suites |
| `make deps` | Fail if a production dependency has a non-open-source license or is banned (Google/Firebase, telemetry, `expo-updates`); see `scripts/check-deps.js` |
| `make release-manifest` | Fail if release builds could get network permissions; see [No network in release builds](#no-network-in-release-builds) |
| `make doctor` | `expo-doctor` |

No make? Use `npm run dev`, `npm run dev:usb`, `npm run check`, `npm run check:deps`, `npm test` (Jest), `npm run test:deps`, `npm run test:release-manifest`, etc. `npm run check` runs lint, typecheck, Jest, the script tests, the deps guard and the release-manifest guard, but not the Python tests (use `make check` for those).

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
