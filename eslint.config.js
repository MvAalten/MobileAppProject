// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/**
 * Device modules that only the platform interface (`src/platform/`) and the database's
 * device boundary (`src/db/native.ts`, `src/db/native.web.ts`) may import. Everything else
 * goes through `@/platform` (or `@/db`). The `/*` entries also catch subpaths such as
 * `expo-file-system/legacy`. Tests get mocked modules with `jest.requireMock(...)`.
 */
const DEVICE_MODULES = [
  'expo-secure-store',
  'expo-file-system',
  'expo-crypto',
  'expo-location',
  'expo-camera',
  'expo-local-authentication',
  '@op-engineering/op-sqlite',
];

const PLATFORM_BOUNDARY = ['src/platform/**', 'src/db/native.ts', 'src/db/native.web.ts'];

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    files: ['**/*.{js,jsx,ts,tsx,mjs,cjs}'],
    ignores: PLATFORM_BOUNDARY,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: DEVICE_MODULES.flatMap((name) => [name, `${name}/*`]),
              message:
                'Use the platform interface (@/platform) instead. Only src/platform/ and src/db/native*.ts may import device modules.',
            },
          ],
        },
      ],
    },
  },
]);
