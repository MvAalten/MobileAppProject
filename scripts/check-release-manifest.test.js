/**
 * Tests for scripts/check-release-manifest.js, run with the built-in runner:
 *   node --test scripts/check-release-manifest.test.js      (or: npm run test:release-manifest)
 * No dependencies, no network. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const g = require('./check-release-manifest.js');
const { buildReleaseManifest } = require('../plugins/with-no-internet-release.js');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(__dirname, 'check-release-manifest.js');
const VALID = buildReleaseManifest();

const withoutPermission = (name) =>
  VALID.split('\n')
    .filter((l) => !l.includes(`"${name}"`))
    .join('\n');

describe('pluginRegistered', () => {
  test('true for the real app.json', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
    assert.equal(g.pluginRegistered(appJson), true);
  });
  test('false when the plugin is missing', () => {
    assert.equal(g.pluginRegistered({ expo: { plugins: ['expo-router', ['expo-image', {}]] } }), false);
  });
  test('false with no plugins key, no expo key, or empty plugins', () => {
    assert.equal(g.pluginRegistered({ expo: {} }), false);
    assert.equal(g.pluginRegistered({}), false);
    assert.equal(g.pluginRegistered({ expo: { plugins: [] } }), false);
  });
  test('true for string form', () => {
    assert.equal(g.pluginRegistered({ expo: { plugins: [g.PLUGIN_REF] } }), true);
  });
  test('true for array form [path, {}]', () => {
    assert.equal(g.pluginRegistered({ expo: { plugins: [[g.PLUGIN_REF, {}]] } }), true);
  });
  test('false when the path lacks ./ or .js (fails safe, exact match only)', () => {
    assert.equal(g.pluginRegistered({ expo: { plugins: ['./plugins/with-no-internet-release'] } }), false);
    assert.equal(g.pluginRegistered({ expo: { plugins: ['plugins/with-no-internet-release.js'] } }), false);
  });
  test('false when the path only appears as an option of another plugin', () => {
    assert.equal(g.pluginRegistered({ expo: { plugins: [['expo-image', g.PLUGIN_REF]] } }), false);
  });
});

describe('xmlStructureProblem', () => {
  test('valid manifest passes', () => assert.equal(g.xmlStructureProblem(VALID), null));
  // \uFEFF is a byte order mark, written as an escape so it stays visible.
  test('valid with a BOM passes', () => assert.equal(g.xmlStructureProblem('\uFEFF' + VALID), null));
  test('CRLF line endings pass', () => {
    assert.equal(g.xmlStructureProblem(VALID.replace(/\n/g, '\r\n')), null);
  });
  test('unclosed manifest', () => {
    assert.match(g.xmlStructureProblem(VALID.replace('</manifest>', '')), /unclosed <manifest>/);
  });
  test('stray closing tag', () => {
    assert.match(g.xmlStructureProblem(VALID.replace('</manifest>', '</manifest></manifest>')), /unbalanced/);
  });
  test('two roots', () => {
    assert.match(g.xmlStructureProblem(VALID + '<manifest></manifest>'), /expected 1 root element, found 2/);
  });
  test('root that is not manifest', () => {
    assert.match(g.xmlStructureProblem('<foo></foo>'), /not <manifest>/);
  });
  test('text outside the root', () => {
    assert.equal(g.xmlStructureProblem('hello ' + VALID), 'text outside the root element');
  });
  test('malformed tag', () => {
    assert.equal(g.xmlStructureProblem(VALID.replace('tools:node="remove" />', 'tools:node="remove" <')), 'malformed tag');
  });
  test('empty input', () => {
    assert.equal(g.xmlStructureProblem(''), 'expected 1 root element, found 0');
  });
});

describe('manifestProblems', () => {
  test('valid manifest has no problems', () => assert.deepEqual(g.manifestProblems(VALID), []));

  for (const name of g.EXPECTED_REMOVED) {
    test(`missing ${name} is caught`, () => {
      const problems = g.manifestProblems(withoutPermission(name));
      assert.deepEqual(problems, [`${name} is not removed`]);
    });
  }

  test('uses-permission without remove is caught', () => {
    const xml = VALID.replace(
      '<uses-permission android:name="android.permission.INTERNET" tools:node="remove" />',
      '<uses-permission android:name="android.permission.INTERNET" />'
    );
    const problems = g.manifestProblems(xml);
    assert.ok(problems.includes('android.permission.INTERNET is not tools:node="remove"'));
    assert.ok(problems.includes('android.permission.INTERNET is not removed'));
  });

  test('an extra non-remove permission is caught', () => {
    const xml = VALID.replace(
      '</manifest>',
      '<uses-permission android:name="android.permission.CAMERA" /></manifest>'
    );
    assert.deepEqual(g.manifestProblems(xml), ['android.permission.CAMERA is not tools:node="remove"']);
  });

  test('a nameless uses-permission with remove is tolerated (harmless: removes nothing)', () => {
    const xml = VALID.replace('</manifest>', '<uses-permission tools:node="remove" /></manifest>');
    assert.deepEqual(g.manifestProblems(xml), []);
  });

  test('missing tools namespace is caught', () => {
    const xml = VALID.replace('xmlns:tools="http://schemas.android.com/tools"', '');
    assert.ok(g.manifestProblems(xml).includes('tools namespace is not declared'));
  });

  test('unclosed manifest is caught', () => {
    const problems = g.manifestProblems(VALID.replace('</manifest>', ''));
    assert.ok(problems.some((p) => /not well-formed XML: unclosed <manifest>/.test(p)));
  });

  test('two roots is caught', () => {
    const problems = g.manifestProblems(VALID + '<manifest></manifest>');
    assert.ok(problems.some((p) => /expected 1 root element/.test(p)));
  });
});

describe('DYNAMIC_CONFIGS', () => {
  test('lists the five app.config.* variants', () => {
    assert.deepEqual(g.DYNAMIC_CONFIGS, [
      'app.config.js',
      'app.config.ts',
      'app.config.mjs',
      'app.config.cjs',
      'app.config.json',
    ]);
  });
  test('none exists in the real repo', () => {
    for (const f of g.DYNAMIC_CONFIGS) assert.equal(fs.existsSync(path.join(ROOT, f)), false, f);
  });
});

describe('guard CLI', () => {
  test('exits 0 on the real repo', () => {
    const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^OK release manifest removes ${g.EXPECTED_REMOVED.length} network permissions`));
  });
});

describe('main() against a temp root', () => {
  const PLUGIN_ABS = path.join(ROOT, g.PLUGIN_REF);
  const GOOD_APP_JSON = { expo: { plugins: [g.PLUGIN_REF] } };
  const tmpDirs = [];
  const mkRoot = (appJson = GOOD_APP_JSON) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-root-'));
    tmpDirs.push(dir);
    if (appJson) fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify(appJson));
    return dir;
  };
  // Stub plugin: a CommonJS module whose body decides what the android mod writes.
  const mkPlugin = (dir, body) => {
    const file = path.join(dir, 'stub-plugin.js');
    fs.writeFileSync(
      file,
      `const fs = require('node:fs');
const path = require('node:path');
const real = require(${JSON.stringify(PLUGIN_ABS)});
module.exports = (config) => {
  config.mods = { android: { dangerous: async (cfg) => {
    const root = cfg.modRequest.platformProjectRoot;
    ${body}
    return cfg;
  } } };
  return config;
};
module.exports.writeReleaseManifest = real.writeReleaseManifest;`
    );
    return file;
  };
  const run = async (opts) => {
    const errors = [];
    const logs = [];
    const origErr = console.error;
    const origLog = console.log;
    console.error = (...a) => errors.push(a.join(' '));
    console.log = (...a) => logs.push(a.join(' '));
    try {
      const code = await g.main(opts);
      return { code, errors, logs };
    } finally {
      console.error = origErr;
      console.log = origLog;
    }
  };
  // Runs fn with os.tmpdir() pointed at a private, empty folder (TMPDIR on Linux/macOS,
  // TEMP/TMP on Windows), so another guard run sharing the real temp folder can't make the
  // cleanup assertions flaky. Returns the guard's leftover temp dirs.
  const leftoverTmpDirs = async (fn) => {
    const priv = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-private-tmp-'));
    tmpDirs.push(priv);
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
    Object.assign(process.env, { TMPDIR: priv, TEMP: priv, TMP: priv });
    try {
      assert.equal(os.tmpdir(), priv);
      await fn();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    return fs.readdirSync(priv).filter((n) => n.startsWith('release-manifest-'));
  };

  test.after(() => {
    for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
  });

  test('passes with the real plugin and a good app.json', async () => {
    const r = await run({ root: mkRoot() });
    assert.equal(r.code, 0, r.errors.join('\n'));
    assert.deepEqual(r.errors, []);
    assert.match(r.logs[0], /^OK release manifest removes 8/);
  });

  test('passes with a stub plugin that delegates to the real writer', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(dir, 'real.writeReleaseManifest(root);');
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 0, r.errors.join('\n'));
  });

  for (const f of g.DYNAMIC_CONFIGS) {
    test(`fails when ${f} exists`, async () => {
      const dir = mkRoot();
      fs.writeFileSync(path.join(dir, f), '');
      const r = await run({ root: dir });
      assert.equal(r.code, 1);
      assert.ok(r.errors.some((e) => e.startsWith(`FAIL ${f} exists`)), r.errors.join('\n'));
    });
  }

  test('fails when app.json does not register the plugin', async () => {
    const r = await run({ root: mkRoot({ expo: { plugins: ['expo-router'] } }) });
    assert.equal(r.code, 1);
    assert.ok(r.errors.some((e) => /^FAIL app\.json expo\.plugins does not include/.test(e)));
  });

  test('fails when the plugin drops INTERNET', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(
      dir,
      "real.writeReleaseManifest(root, real.RELEASE_REMOVED_PERMISSIONS.filter((p) => !p.endsWith('.INTERNET')));"
    );
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(r.errors.includes('FAIL release manifest: android.permission.INTERNET is not removed'), r.errors.join('\n'));
  });

  test('fails when the plugin writes to src/main', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(
      dir,
      "real.writeReleaseManifest(root); fs.mkdirSync(path.join(root, 'app', 'src', 'main'), { recursive: true });"
    );
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(r.errors.some((e) => /wrote outside src\/release/.test(e)), r.errors.join('\n'));
  });

  test('fails when the plugin is not idempotent', async () => {
    // The guard calls the real writeReleaseManifest for the second run, so the stub
    // must leave a marked file that differs from the real output.
    const dir = mkRoot();
    const stub = mkPlugin(
      dir,
      "const f = path.join(root, 'app', 'src', 'release', 'AndroidManifest.xml');" +
        "fs.mkdirSync(path.dirname(f), { recursive: true });" +
        "fs.writeFileSync(f, real.buildReleaseManifest().replace('</manifest>', '<!-- extra -->\\n</manifest>'));"
    );
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(r.errors.includes('FAIL plugin is not idempotent: second run changed the release manifest'), r.errors.join('\n'));
  });

  test('fails when the plugin writes nothing', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(dir, '');
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(
      r.errors.includes('FAIL plugin did not write android/app/src/release/AndroidManifest.xml'),
      r.errors.join('\n')
    );
  });

  test('removes its temp dir even when the check fails', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(dir, '');
    const left = await leftoverTmpDirs(async () => {
      const r = await run({ root: dir, pluginPath: stub });
      assert.equal(r.code, 1);
    });
    assert.deepEqual(left, []);
  });

  test('removes its temp dir when the plugin throws', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(dir, "throw new Error('boom');");
    const left = await leftoverTmpDirs(async () => {
      await assert.rejects(run({ root: dir, pluginPath: stub }), /boom/);
    });
    assert.deepEqual(left, []);
  });
});
