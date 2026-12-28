/**
 * Tests for the no-restricted-imports guard in eslint.config.js: device modules may only be
 * imported in src/platform/ and src/db/native*.ts. Runs the project's real ESLint config on
 * small snippets with the built-in runner:
 *   node --test scripts/platform-import-guard.test.js   (or: make test-platform-guard)
 * No network. Not run by Jest: ESLint loads its config with a dynamic import, which Jest's
 * module system does not support.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { ESLint } = require('eslint');

const ROOT = path.resolve(__dirname, '..');
const eslint = new ESLint({ cwd: ROOT });

const MODULES = [
  'expo-secure-store',
  'expo-file-system',
  'expo-crypto',
  'expo-location',
  'expo-camera',
  'expo-local-authentication',
  '@op-engineering/op-sqlite',
];

const IMPORT_FILE = "import { File } from 'expo-file-system';\nexport { File };\n";

async function restrictedImports(code, file) {
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
  return result.messages.filter((m) => m.ruleId === 'no-restricted-imports');
}

describe('device modules are forbidden outside the platform boundary', () => {
  for (const name of MODULES) {
    test(`import from ${name} in src/app/`, async () => {
      const messages = await restrictedImports(
        `import * as m from '${name}';\nexport { m };\n`,
        'src/app/x.tsx',
      );
      assert.equal(messages.length, 1);
      assert.match(messages[0].message, /@\/platform/);
      assert.equal(messages[0].severity, 2);
    });
  }

  for (const file of [
    'src/components/x.tsx',
    'src/hooks/x.ts',
    'src/db/key-provider.ts',
    'src/db/connection.ts',
    'src/db/native-helpers.ts',
    'src/__tests__/x.test.ts',
    'src/platformish/x.ts',
    'src/x/platform/x.ts',
  ]) {
    test(`in ${file}`, async () => {
      assert.equal((await restrictedImports(IMPORT_FILE, file)).length, 1);
    });
  }

  for (const line of [
    "import { File } from 'expo-file-system/legacy';",
    "import type { SecureStoreOptions } from 'expo-secure-store';",
    "export { open } from '@op-engineering/op-sqlite';",
  ]) {
    test(`also catches: ${line}`, async () => {
      const code = `${line}\nexport const x = 1;\n`;
      assert.equal((await restrictedImports(code, 'src/app/x.tsx')).length, 1);
    });
  }
});

describe('device modules are allowed inside the platform boundary', () => {
  for (const file of [
    'src/platform/files.device.ts',
    'src/platform/new-capability.device.web.ts',
    'src/platform/sub/x.ts',
    'src/db/native.ts',
    'src/db/native.web.ts',
  ]) {
    test(file, async () => {
      assert.equal((await restrictedImports(IMPORT_FILE, file)).length, 0);
    });
  }

  test('feature code may import @/platform and other Expo modules', async () => {
    const code =
      "import { files } from '@/platform';\nimport { Image } from 'expo-image';\nexport { files, Image };\n";
    assert.equal((await restrictedImports(code, 'src/app/x.tsx')).length, 0);
  });
});

// The app's own source is checked by `make lint` (`npx expo lint`), which uses the same config.
