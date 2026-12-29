/**
 * Tests for the no-restricted-imports guard in eslint.config.js: device modules (and the local
 * native module modules/pbkdf2) may only be imported in src/platform/ and src/db/native.ts and native.web.ts. Runs the project's real ESLint config on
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

const GUARD_RULES = new Set(['no-restricted-imports', 'no-restricted-syntax']);

async function restrictedImports(code, file) {
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
  return result.messages.filter((m) => GUARD_RULES.has(m.ruleId));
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

describe('require() and import() of device modules are forbidden too', () => {
  for (const name of MODULES) {
    test(`require('${name}')`, async () => {
      const messages = await restrictedImports(
        `// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const m = require('${name}');\n`,
        'src/app/x.tsx',
      );
      assert.equal(messages.length, 1);
      assert.equal(messages[0].ruleId, 'no-restricted-syntax');
      assert.match(messages[0].message, /@\/platform/);
    });

    test(`import('${name}')`, async () => {
      const messages = await restrictedImports(
        `export const load = () => import('${name}');\n`,
        'src/app/x.tsx',
      );
      assert.equal(messages.length, 1);
      assert.equal(messages[0].ruleId, 'no-restricted-syntax');
    });
  }

  for (const code of [
    "// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const m = require('expo-file-system/legacy');\n",
    "export const load = () => import('@op-engineering/op-sqlite/src/x');\n",
  ]) {
    test(`subpath: ${code.split('\n').at(-2)}`, async () => {
      assert.equal((await restrictedImports(code, 'src/hooks/x.ts')).length, 1);
    });
  }

  for (const code of [
    '// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const m = require(`expo-camera`);\n',
    'export const load = () => import(`expo-camera`);\n',
    'export const load = (x) => import(`expo-file-system/${x}`);\n',
    '// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const m = (x) => require(`@op-engineering/op-sqlite/${x}`);\n',
  ]) {
    test(`template literal: ${code.split('\n').at(-2)}`, async () => {
      const messages = await restrictedImports(code, 'src/app/x.tsx');
      assert.equal(messages.length, 1);
      assert.equal(messages[0].ruleId, 'no-restricted-syntax');
    });
  }

  for (const code of [
    'export const load = () => import(`expo-image`);\n',
    'export const load = () => import(`expo-camera-like`);\n',
    "export const load = () => import('expo-camera-like');\n",
    "export const load = () => import('expo-image');\n",
    "// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const m = require('@/platform');\n",
    "export const m = jest.requireMock('expo-secure-store');\n",
  ]) {
    test(`allows: ${code.split('\n').at(-2)}`, async () => {
      assert.equal((await restrictedImports(code, 'src/__tests__/x.test.ts')).length, 0);
    });
  }

  for (const file of ['src/platform/camera.device.ts', 'src/db/native.ts', 'src/db/native.web.ts']) {
    test(`allowed in ${file}`, async () => {
      const code =
        "// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const a = require('expo-camera');\nexport const b = () => import('expo-location');\n";
      assert.equal((await restrictedImports(code, file)).length, 0);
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

describe('the local native module modules/pbkdf2 is behind the platform boundary too', () => {
  for (const [code, file] of [
    ["import Pbkdf2 from '../../modules/pbkdf2';\nexport { Pbkdf2 };\n", 'src/lock/x.ts'],
    ["import Pbkdf2 from '../modules/pbkdf2/index';\nexport { Pbkdf2 };\n", 'src/app/x.ts'],
    ["export { default } from '../../modules/pbkdf2';\n", 'src/components/x.ts'],
  ]) {
    test(`import in ${file}: ${code.split('\n')[0]}`, async () => {
      const messages = await restrictedImports(code, file);
      assert.equal(messages.length, 1);
      assert.equal(messages[0].ruleId, 'no-restricted-imports');
      assert.match(messages[0].message, /@\/platform/);
    });
  }

  for (const code of [
    "// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const m = require('../../modules/pbkdf2');\n",
    "export const load = () => import('../../modules/pbkdf2');\n",
  ]) {
    test(`require/import: ${code.split('\n').at(-2)}`, async () => {
      const messages = await restrictedImports(code, 'src/lock/x.ts');
      assert.equal(messages.length, 1);
      assert.equal(messages[0].ruleId, 'no-restricted-syntax');
    });
  }

  for (const code of [
    "import x from '../../modules/pbkdf2-like';\nexport { x };\n",
    "import x from '../../mymodules/pbkdf2';\nexport { x };\n",
    "export const m = jest.requireMock('../../modules/pbkdf2');\n",
  ]) {
    test(`allows: ${code.split('\n')[0]}`, async () => {
      assert.equal((await restrictedImports(code, 'src/__tests__/x.test.ts')).length, 0);
    });
  }

  test('allowed in src/platform/crypto.device.ts', async () => {
    const code = "import Pbkdf2 from '../../modules/pbkdf2';\nexport { Pbkdf2 };\n";
    assert.equal((await restrictedImports(code, 'src/platform/crypto.device.ts')).length, 0);
  });
});

// The app's own source is checked by `make lint` (`npx expo lint`), which uses the same config.
