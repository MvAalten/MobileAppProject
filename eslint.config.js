// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/**
 * Device modules that only the platform interface (`src/platform/`) and the database's
 * device boundary (`src/db/native.ts`, `src/db/native.web.ts`) may import. Everything else
 * goes through `@/platform` (or `@/db`). The `/*` entries also catch subpaths such as
 * `expo-file-system/legacy`. The local native modules in `modules/` are banned the same way
 * (`LOCAL_DEVICE_MODULES`). Tests get mocked modules with `jest.requireMock(...)`.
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

/**
 * Local Expo modules (`modules/<name>`, our own native code), imported by relative path. Only
 * the platform interface may import them, like the device modules above. `modules/pbkdf2` is
 * the app lock's PBKDF2 (used by `src/platform/crypto.device.ts`).
 */
const LOCAL_DEVICE_MODULES = ['pbkdf2', 'backup-argon2'];

/** Matches `modules/pbkdf2` at the start or after any `/`, such as `../../modules/pbkdf2/index`. */
const LOCAL_MODULE_SOURCE = `(^|.*\\x2F)modules\\x2F(${LOCAL_DEVICE_MODULES.join('|')})(\\x2F|$)`;

/**
 * The device modules and the local ones as one esquery regex (`\x2F` is `/`, which esquery
 * regexes cannot contain).
 */
const DEVICE_MODULE_REGEX = `/^(${DEVICE_MODULES.map((m) => m.replace('/', '\\x2F')).join('|')})(\\x2F|$)|${LOCAL_MODULE_SOURCE}/`;

const MESSAGE =
  'Use the platform interface (@/platform) instead. Only src/platform/ and src/db/native.ts and native.web.ts may import device modules.';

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
              message: MESSAGE,
            },
            {
              regex: LOCAL_MODULE_SOURCE.replaceAll('\\x2F', '/'),
              message: MESSAGE,
            },
          ],
        },
      ],
      // require('expo-camera') and import('expo-location') are not import declarations. The
      // template-literal selectors catch require(`expo-camera`) and import(`expo-camera/${x}`):
      // they match the literal text before the first ${...}.
      'no-restricted-syntax': [
        'error',
        {
          selector: `CallExpression[callee.name='require'][arguments.0.value=${DEVICE_MODULE_REGEX}]`,
          message: MESSAGE,
        },
        {
          selector: `ImportExpression[source.value=${DEVICE_MODULE_REGEX}]`,
          message: MESSAGE,
        },
        {
          selector: `CallExpression[callee.name='require'][arguments.0.type='TemplateLiteral'][arguments.0.quasis.0.value.cooked=${DEVICE_MODULE_REGEX}]`,
          message: MESSAGE,
        },
        {
          selector: `ImportExpression[source.type='TemplateLiteral'][source.quasis.0.value.cooked=${DEVICE_MODULE_REGEX}]`,
          message: MESSAGE,
        },
      ],
    },
  },
]);
