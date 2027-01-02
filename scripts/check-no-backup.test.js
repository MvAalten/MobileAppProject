/**
 * Tests for scripts/check-no-backup.js, run with the built-in runner:
 *   node --test scripts/check-no-backup.test.js      (or: npm run test:no-backup)
 * No network. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const g = require('./check-no-backup.js');
const { DYNAMIC_CONFIGS } = require('./check-release-manifest.js');
const { buildFullBackupContent, buildDataExtractionRules } = require('../plugins/with-no-backup.js');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(__dirname, 'check-no-backup.js');
const FULL = buildFullBackupContent();
const RULES = buildDataExtractionRules();
const REAL_APP_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));

const GOOD_APP_JSON = {
  expo: {
    android: { allowBackup: false },
    plugins: [g.PLUGIN_REF, ['expo-secure-store', { configureAndroidBackup: false }]],
  },
};
const withoutDomain = (xml, d) =>
  xml
    .split('\n')
    .filter((l) => !l.includes(`domain="${d}"`))
    .join('\n');

const resolve = (name) =>
  name === g.PLUGIN_REF
    ? require(path.join(ROOT, g.PLUGIN_REF))
    : require(require.resolve(`${name}/app.plugin.js`, { paths: [ROOT] }));

describe('appJsonProblems', () => {
  test('real app.json has none', () => assert.deepEqual(g.appJsonProblems(REAL_APP_JSON), []));
  test('good minimal app.json has none', () => assert.deepEqual(g.appJsonProblems(GOOD_APP_JSON), []));
  test('plugin missing', () => {
    const j = { expo: { android: { allowBackup: false }, plugins: ['expo-router'] } };
    assert.deepEqual(g.appJsonProblems(j), [`app.json expo.plugins does not include "${g.PLUGIN_REF}"`]);
  });
  test('plugin in array form counts; as an option of another plugin does not', () => {
    const base = { android: { allowBackup: false } };
    assert.deepEqual(g.appJsonProblems({ expo: { ...base, plugins: [[g.PLUGIN_REF, {}]] } }), []);
    assert.equal(g.appJsonProblems({ expo: { ...base, plugins: [['expo-image', g.PLUGIN_REF]] } }).length, 1);
  });
  for (const allowBackup of [true, undefined, 'false']) {
    test(`android.allowBackup ${JSON.stringify(allowBackup)} is caught`, () => {
      const j = { expo: { android: { allowBackup }, plugins: [g.PLUGIN_REF] } };
      assert.deepEqual(g.appJsonProblems(j), ['app.json expo.android.allowBackup must be false']);
    });
  }
  test('no android key at all is caught', () => {
    assert.deepEqual(g.appJsonProblems({ expo: { plugins: [g.PLUGIN_REF] } }), [
      'app.json expo.android.allowBackup must be false',
    ]);
  });
  for (const entry of [
    'expo-secure-store',
    ['expo-secure-store'],
    ['expo-secure-store', {}],
    ['expo-secure-store', { configureAndroidBackup: true }],
    ['expo-secure-store', { faceIDPermission: false }],
  ]) {
    test(`expo-secure-store ${JSON.stringify(entry)} is caught (default is true)`, () => {
      const j = { expo: { android: { allowBackup: false }, plugins: [g.PLUGIN_REF, entry] } };
      const p = g.appJsonProblems(j);
      assert.equal(p.length, 1);
      assert.match(p[0], /configureAndroidBackup: false/);
    });
  }
  test('no expo-secure-store at all is fine', () => {
    assert.deepEqual(g.appJsonProblems({ expo: { android: { allowBackup: false }, plugins: [g.PLUGIN_REF] } }), []);
  });
});

describe('runManifestChain (real plugins)', () => {
  test('real app.json: our rules win over the template and secure-store values, no warning', async () => {
    const { attrs, warnings } = await g.runManifestChain(REAL_APP_JSON, g.templateManifest(), resolve);
    assert.deepEqual(g.manifestAttrProblems(attrs), []);
    assert.equal(attrs['android:name'], '.MainApplication');
    // expo-secure-store is listed after our plugin, so its mod runs first and (with false)
    // removes its own refs; ours then sets the values with nothing to warn about.
    assert.deepEqual(warnings, []);
  });

  test('expo-secure-store with configureAndroidBackup: false leaves our attributes alone', async () => {
    const manifest = g.templateManifest();
    Object.assign(manifest.manifest.application[0].$, g.EXPECTED_MANIFEST);
    const j = { expo: { plugins: [['expo-secure-store', { configureAndroidBackup: false }]] } };
    const { attrs, warnings } = await g.runManifestChain(j, manifest, resolve);
    assert.deepEqual(g.manifestAttrProblems(attrs), []);
    assert.deepEqual(warnings, []);
  });

  test('expo-secure-store with false alone removes its own refs', async () => {
    const j = { expo: { plugins: [['expo-secure-store', { configureAndroidBackup: false }]] } };
    const { attrs } = await g.runManifestChain(j, g.templateManifest(), resolve);
    assert.equal(attrs['android:fullBackupContent'], undefined);
    assert.equal(attrs['android:dataExtractionRules'], undefined);
  });

  test('our plugin wins in either order, even with secure-store true', async () => {
    for (const plugins of [
      [g.PLUGIN_REF, ['expo-secure-store', { configureAndroidBackup: true }]],
      [['expo-secure-store', { configureAndroidBackup: true }], g.PLUGIN_REF],
    ]) {
      const { attrs } = await g.runManifestChain({ expo: { plugins } }, g.templateManifest(), resolve);
      assert.deepEqual(g.manifestAttrProblems(attrs), [], JSON.stringify(plugins));
    }
  });

  test('without our plugin the template values are reported', async () => {
    const j = { expo: { plugins: [['expo-secure-store', { configureAndroidBackup: true }]] } };
    const { attrs } = await g.runManifestChain(j, g.templateManifest(), resolve);
    const p = g.manifestAttrProblems(attrs);
    assert.equal(p.length, 3);
    assert.match(p[0], /^android:allowBackup is "true", expected "false"$/);
  });

  test('throws when no plugin registers a manifest mod', async () => {
    await assert.rejects(g.runManifestChain({ expo: { plugins: [] } }, g.templateManifest(), resolve), /no android manifest mod/);
  });
});

describe('manifestAttrProblems', () => {
  test('expected values pass', () => assert.deepEqual(g.manifestAttrProblems(g.EXPECTED_MANIFEST), []));
  test('missing attributes are reported', () => {
    assert.equal(g.manifestAttrProblems({}).length, 3);
  });
  test('wrong dataExtractionRules is reported', () => {
    const p = g.manifestAttrProblems({
      ...g.EXPECTED_MANIFEST,
      'android:dataExtractionRules': '@xml/secure_store_data_extraction_rules',
    });
    assert.deepEqual(p, [
      'android:dataExtractionRules is "@xml/secure_store_data_extraction_rules", expected "@xml/no_data_extraction_rules"',
    ]);
  });
});

describe('fullBackupContentProblems', () => {
  test('generated file passes', () => assert.deepEqual(g.fullBackupContentProblems(FULL), []));
  test('CRLF passes', () => assert.deepEqual(g.fullBackupContentProblems(FULL.replace(/\n/g, '\r\n')), []));
  for (const d of g.EXPECTED_DOMAINS) {
    test(`missing ${d} is caught`, () => {
      assert.deepEqual(g.fullBackupContentProblems(withoutDomain(FULL, d)), [`domain ${d} is not excluded`]);
    });
  }
  test('an include is caught', () => {
    const xml = FULL.replace('</full-backup-content>', '<include domain="file" path="." />\n</full-backup-content>');
    assert.deepEqual(g.fullBackupContentProblems(xml), ['has an <include>']);
  });
  test('an include inside a comment is ignored', () => {
    const xml = FULL.replace('</full-backup-content>', '<!-- <include domain="file" path="." /> -->\n</full-backup-content>');
    assert.deepEqual(g.fullBackupContentProblems(xml), []);
  });
  test('an exclude in a comment does not count', () => {
    const xml = withoutDomain(FULL, 'root').replace(
      '</full-backup-content>',
      '<!-- <exclude domain="root" path="." /> -->\n</full-backup-content>'
    );
    assert.deepEqual(g.fullBackupContentProblems(xml), ['domain root is not excluded']);
  });
  test('an exclude with a narrower path does not count', () => {
    const xml = FULL.replace('domain="database" path="."', 'domain="database" path="fitness.db"');
    assert.deepEqual(g.fullBackupContentProblems(xml), ['domain database is not excluded']);
  });
  test('wrong root element is caught', () => {
    const xml = FULL.replace(/full-backup-content/g, 'data-extraction-rules');
    assert.ok(g.fullBackupContentProblems(xml).some((p) => /root element is not <full-backup-content>/.test(p)));
  });
  test('unclosed root is caught', () => {
    const p = g.fullBackupContentProblems(FULL.replace('</full-backup-content>', ''));
    assert.ok(p.some((x) => /unclosed <full-backup-content>/.test(x)));
  });
});

describe('dataExtractionRulesProblems', () => {
  test('generated file passes', () => assert.deepEqual(g.dataExtractionRulesProblems(RULES), []));
  for (const section of ['cloud-backup', 'device-transfer']) {
    test(`missing <${section}> is caught`, () => {
      const xml = RULES.replace(new RegExp(`\\s*<${section}>[\\s\\S]*?</${section}>`), '');
      assert.deepEqual(g.dataExtractionRulesProblems(xml), [`expected 1 <${section}>, found 0`]);
    });
    test(`an empty self-closing <${section} /> is caught`, () => {
      const xml = RULES.replace(new RegExp(`<${section}>[\\s\\S]*?</${section}>`), `<${section} />`);
      const p = g.dataExtractionRulesProblems(xml);
      assert.equal(p.length, g.EXPECTED_DOMAINS.length);
      assert.ok(p.every((x) => x.startsWith(`${section}: domain `)));
    });
    test(`a domain missing only in <${section}> is caught`, () => {
      const re = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`);
      const xml = RULES.replace(re, (m) => withoutDomain(m, 'device_database'));
      assert.deepEqual(g.dataExtractionRulesProblems(xml), [`${section}: domain device_database is not excluded`]);
    });
  }
  test('two <cloud-backup> blocks are caught', () => {
    const xml = RULES.replace('<device-transfer>', '<cloud-backup></cloud-backup>\n    <device-transfer>');
    assert.ok(g.dataExtractionRulesProblems(xml).includes('expected 1 <cloud-backup>, found 2'));
  });
  test('an include is caught', () => {
    const xml = RULES.replace('</device-transfer>', '<include domain="sharedpref" path="." />\n</device-transfer>');
    assert.ok(g.dataExtractionRulesProblems(xml).includes('has an <include>'));
  });
  test('wrong root element is caught', () => {
    const xml = RULES.replace(/data-extraction-rules/g, 'full-backup-content');
    assert.ok(g.dataExtractionRulesProblems(xml).some((p) => /root element is not <data-extraction-rules>/.test(p)));
  });
});

describe('guard CLI', () => {
  test('exits 0 on the real repo', () => {
    const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^OK no backup: allowBackup=false, ${g.EXPECTED_DOMAINS.length} domains excluded`));
  });
});

describe('main() against a temp root', () => {
  const PLUGIN_ABS = path.join(ROOT, g.PLUGIN_REF);
  const tmpDirs = [];
  const mkRoot = (appJson = GOOD_APP_JSON) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-backup-guard-root-'));
    tmpDirs.push(dir);
    fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify(appJson));
    return dir;
  };
  // Stub plugin: the real manifest mod plus a dangerous mod whose body decides what is written.
  const mkPlugin = (dir, body) => {
    const file = path.join(dir, 'stub-plugin.js');
    fs.writeFileSync(
      file,
      `const fs = require('node:fs');
const path = require('node:path');
const real = require(${JSON.stringify(PLUGIN_ABS)});
module.exports = (config) => {
  config = real(config);
  config.mods.android.dangerous = async (cfg) => {
    const root = cfg.modRequest.platformProjectRoot;
    ${body}
    return cfg;
  };
  return config;
};`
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

  test.after(() => {
    for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
  });

  test('passes with the real plugin and a good app.json', async () => {
    const r = await run({ root: mkRoot() });
    assert.equal(r.code, 0, r.errors.join('\n'));
    assert.match(r.logs[0], /^OK no backup/);
  });

  test('passes with a stub that delegates to the real writer', async () => {
    const dir = mkRoot();
    const r = await run({ root: dir, pluginPath: mkPlugin(dir, 'real.writeBackupRules(root);') });
    assert.equal(r.code, 0, r.errors.join('\n'));
  });

  for (const f of DYNAMIC_CONFIGS) {
    test(`fails when ${f} exists`, async () => {
      const dir = mkRoot();
      fs.writeFileSync(path.join(dir, f), '');
      const r = await run({ root: dir });
      assert.equal(r.code, 1);
      assert.ok(r.errors.some((e) => e.startsWith(`FAIL ${f} exists`)), r.errors.join('\n'));
    });
  }

  test('fails when secure-store keeps its own backup rules', async () => {
    const j = { expo: { ...GOOD_APP_JSON.expo, plugins: [g.PLUGIN_REF, ['expo-secure-store', { configureAndroidBackup: true }]] } };
    const r = await run({ root: mkRoot(j) });
    assert.equal(r.code, 1);
    assert.ok(r.errors.some((e) => /configureAndroidBackup: false/.test(e)), r.errors.join('\n'));
  });

  test('fails when the plugin is not registered', async () => {
    const j = { expo: { android: { allowBackup: false }, plugins: ['expo-router'] } };
    const r = await run({ root: mkRoot(j) });
    assert.equal(r.code, 1);
    assert.ok(r.errors.includes(`FAIL app.json expo.plugins does not include "${g.PLUGIN_REF}"`), r.errors.join('\n'));
  });

  test('fails when the manifest mod is a no-op', async () => {
    const dir = mkRoot();
    const stub = path.join(dir, 'noop-manifest.js');
    fs.writeFileSync(
      stub,
      `const real = require(${JSON.stringify(PLUGIN_ABS)});
module.exports = (config) => { config = real(config); config.mods.android.manifest = async (c) => c; return config; };
module.exports.writeBackupRules = real.writeBackupRules;`
    );
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(
      r.errors.includes('FAIL manifest after app.json plugins: android:allowBackup is "true", expected "false"'),
      r.errors.join('\n')
    );
  });

  test('fails when the plugin drops a domain', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(dir, "real.writeBackupRules(root, real.DOMAINS.filter((d) => d !== 'device_sharedpref'));");
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    for (const e of [
      'FAIL no_backup_rules.xml: domain device_sharedpref is not excluded',
      'FAIL no_data_extraction_rules.xml: cloud-backup: domain device_sharedpref is not excluded',
      'FAIL no_data_extraction_rules.xml: device-transfer: domain device_sharedpref is not excluded',
    ]) {
      assert.ok(r.errors.includes(e), `${e}\n${r.errors.join('\n')}`);
    }
  });

  test('fails when the plugin writes nothing', async () => {
    const dir = mkRoot();
    const r = await run({ root: dir, pluginPath: mkPlugin(dir, '') });
    assert.equal(r.code, 1);
    assert.ok(r.errors.includes('FAIL plugin did not write android/app/src/main/res/xml/no_backup_rules.xml'), r.errors.join('\n'));
    assert.ok(r.errors.includes('FAIL plugin did not write android/app/src/main/res/xml/no_data_extraction_rules.xml'));
  });

  test('fails when the plugin writes another file', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(
      dir,
      "real.writeBackupRules(root); fs.writeFileSync(path.join(root, 'app', 'src', 'main', 'res', 'xml', 'x.xml'), '');"
    );
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(r.errors.some((e) => /wrote files other than the two rule files: .*x\.xml/.test(e)), r.errors.join('\n'));
  });

  test('fails when the plugin is not idempotent', async () => {
    const dir = mkRoot();
    const stub = mkPlugin(
      dir,
      "real.writeBackupRules(root); const f = path.join(root, real.BACKUP_RULES_PATH);" +
        "fs.appendFileSync(f, '<!-- ' + Date.now() + Math.random() + ' -->\\n');"
    );
    const r = await run({ root: dir, pluginPath: stub });
    assert.equal(r.code, 1);
    assert.ok(r.errors.includes('FAIL plugin is not idempotent: second run changed no_backup_rules.xml'), r.errors.join('\n'));
  });

  test('removes its temp dir when the plugin throws', async () => {
    const priv = fs.mkdtempSync(path.join(os.tmpdir(), 'no-backup-private-tmp-'));
    tmpDirs.push(priv);
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
    Object.assign(process.env, { TMPDIR: priv, TEMP: priv, TMP: priv });
    try {
      const dir = mkRoot();
      await assert.rejects(run({ root: dir, pluginPath: mkPlugin(dir, "throw new Error('boom');") }), /boom/);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    assert.deepEqual(fs.readdirSync(priv).filter((n) => n.startsWith('no-backup-') && !n.startsWith('no-backup-guard-root-')), []);
  });
});
