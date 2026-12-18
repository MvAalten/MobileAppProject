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
| `make check` | Lint + typecheck + tests + deps: run before every commit |
| `make lint` | ESLint for the app, ruff for `tools/` |
| `make format` | ruff autofix + format for Python |
| `make typecheck` | `tsc --noEmit` |
| `make test` | All tests: `test-py` (pytest for `tools/`), `test-deps` (`node --test` for `scripts/check-deps.js`), `test-js` (Jest for the app in `src/`) |
| `make test-py` / `make test-deps` / `make test-js` | Run one of the three suites |
| `make deps` | Fail if a production dependency has a non-open-source license or is banned (Google/Firebase, telemetry, `expo-updates`); see `scripts/check-deps.js` |
| `make doctor` | `expo-doctor` |

No make? Use `npm run dev`, `npm run dev:usb`, `npm run check`, `npm run check:deps`, `npm test` (Jest), `npm run test:deps`, etc. `npm run check` runs lint, typecheck, Jest, the script tests and the deps guard, but not the Python tests (use `make check` for those).

CI runs `make check` on Linux and Windows for every pull request (`.github/workflows/check.yml`).

Python lives in `tools/` (reference-data build scripts) and is configured in `pyproject.toml`.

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
