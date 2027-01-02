/**
 * Tests for plugins/with-no-backup.js, run with the built-in runner:
 *   node --test plugins/with-no-backup.test.js      (or: npm run test:no-backup)
 * No network, no `expo prebuild`. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const plugin = require('./with-no-backup.js');
const guard = require('../scripts/check-no-backup.js');
const { xmlStructureProblem } = require('../scripts/check-release-manifest.js');

const {
  buildFullBackupContent,
  buildDataExtractionRules,
  writeBackupRules,
  writeOwnedFile,
  setNoBackup,
  DOMAINS,
  MARKER,
  PLUGIN_NAME,
  BACKUP_RULES_PATH,
  EXTRACTION_RULES_PATH,
  BACKUP_RULES_REF,
  EXTRACTION_RULES_REF,
} = plugin;

let tmp;
let androidRoot;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'no-backup-test-'));
  androidRoot = path.join(tmp, 'android');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const backupFile = () => path.join(androidRoot, BACKUP_RULES_PATH);
const extractionFile = () => path.join(androidRoot, EXTRACTION_RULES_PATH);

const app = (attrs) => ({
  manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication', ...attrs } }] },
});

describe('DOMAINS', () => {
  test('equals the guard EXPECTED_DOMAINS', () => {
    assert.deepEqual(DOMAINS, guard.EXPECTED_DOMAINS);
  });
  test('has all nine domains, no duplicates', () => {
    assert.equal(new Set(DOMAINS).size, 9);
    for (const d of ['root', 'file', 'database', 'sharedpref']) {
      assert.ok(DOMAINS.includes(d), d);
      assert.ok(DOMAINS.includes(`device_${d}`), `device_${d}`);
    }
    // Android has no device_external domain.
    assert.ok(DOMAINS.includes('external'));
  });
});

describe('buildFullBackupContent', () => {
  const xml = buildFullBackupContent();

  test('is well-formed with root <full-backup-content>, marker and trailing newline', () => {
    assert.equal(xmlStructureProblem(xml, 'full-backup-content'), null);
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
    assert.equal(xml.split('\n')[2].trim(), MARKER);
    assert.ok(xml.endsWith('</full-backup-content>\n'));
  });

  test('one exclude with path="." per domain and no include', () => {
    const lines = xml.split('\n').filter((l) => l.includes('<exclude'));
    assert.equal(lines.length, DOMAINS.length);
    for (const d of DOMAINS) {
      assert.equal(lines.filter((l) => l.includes(`domain="${d}" path="."`)).length, 1, d);
    }
    assert.doesNotMatch(xml, /<include/);
  });

  test('passes the guard check and is deterministic', () => {
    assert.deepEqual(guard.fullBackupContentProblems(xml), []);
    assert.equal(buildFullBackupContent(), xml);
  });
});

describe('buildDataExtractionRules', () => {
  const xml = buildDataExtractionRules();

  test('is well-formed with root <data-extraction-rules> and the marker', () => {
    assert.equal(xmlStructureProblem(xml, 'data-extraction-rules'), null);
    assert.equal(xml.split('\n')[2].trim(), MARKER);
    assert.ok(xml.endsWith('</data-extraction-rules>\n'));
  });

  test('cloud-backup and device-transfer each exclude every domain', () => {
    for (const section of ['cloud-backup', 'device-transfer']) {
      const m = xml.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`));
      assert.ok(m, section);
      assert.deepEqual([...guard.excludedDomains(m[1])].sort(), [...DOMAINS].sort(), section);
    }
    assert.equal((xml.match(/<exclude /g) || []).length, 2 * DOMAINS.length);
    assert.doesNotMatch(xml, /<include/);
  });

  test('passes the guard check and is deterministic', () => {
    assert.deepEqual(guard.dataExtractionRulesProblems(xml), []);
    assert.equal(buildDataExtractionRules(), xml);
  });

  test('accepts a custom domain list', () => {
    const custom = buildDataExtractionRules(['root']);
    assert.equal((custom.match(/<exclude /g) || []).length, 2);
  });
});

describe('writeBackupRules', () => {
  test('fresh write: both files under res/xml, changed true', () => {
    const r = writeBackupRules(androidRoot);
    assert.deepEqual(
      r.map((x) => [x.file, x.changed]),
      [
        [backupFile(), true],
        [extractionFile(), true],
      ]
    );
    assert.equal(fs.readFileSync(backupFile(), 'utf8'), buildFullBackupContent());
    assert.equal(fs.readFileSync(extractionFile(), 'utf8'), buildDataExtractionRules());
    assert.equal(BACKUP_RULES_PATH, path.join('app', 'src', 'main', 'res', 'xml', 'no_backup_rules.xml'));
    assert.equal(
      EXTRACTION_RULES_PATH,
      path.join('app', 'src', 'main', 'res', 'xml', 'no_data_extraction_rules.xml')
    );
  });

  test('second run: changed false, byte-identical', () => {
    writeBackupRules(androidRoot);
    const a = fs.readFileSync(backupFile());
    const b = fs.readFileSync(extractionFile());
    const r = writeBackupRules(androidRoot);
    assert.deepEqual(
      r.map((x) => x.changed),
      [false, false]
    );
    assert.ok(a.equals(fs.readFileSync(backupFile())));
    assert.ok(b.equals(fs.readFileSync(extractionFile())));
  });

  test('a stale file with the marker is overwritten', () => {
    fs.mkdirSync(path.dirname(extractionFile()), { recursive: true });
    fs.writeFileSync(extractionFile(), `<data-extraction-rules>\n${MARKER}\n</data-extraction-rules>\n`);
    const r = writeBackupRules(androidRoot);
    assert.equal(r[1].changed, true);
    assert.equal(fs.readFileSync(extractionFile(), 'utf8'), buildDataExtractionRules());
  });

  test('a CRLF copy of a marked file is rewritten', () => {
    fs.mkdirSync(path.dirname(backupFile()), { recursive: true });
    fs.writeFileSync(backupFile(), buildFullBackupContent().replace(/\n/g, '\r\n'));
    assert.equal(writeBackupRules(androidRoot)[0].changed, true);
    assert.equal(fs.readFileSync(backupFile(), 'utf8'), buildFullBackupContent());
  });

  for (const which of ['backup', 'extraction']) {
    test(`a foreign ${which} file throws, and neither file is written`, () => {
      const foreignFile = which === 'backup' ? backupFile() : extractionFile();
      const otherFile = which === 'backup' ? extractionFile() : backupFile();
      const foreign = '<full-backup-content>\n  <include domain="root" path="." />\n</full-backup-content>\n';
      fs.mkdirSync(path.dirname(foreignFile), { recursive: true });
      fs.writeFileSync(foreignFile, foreign);
      assert.throws(
        () => writeBackupRules(androidRoot),
        (err) => {
          assert.ok(err.message.includes(PLUGIN_NAME));
          assert.ok(err.message.includes(foreignFile));
          assert.match(err.message, /not written by this plugin/);
          return true;
        }
      );
      assert.equal(fs.readFileSync(foreignFile, 'utf8'), foreign);
      assert.equal(fs.existsSync(otherFile), false);
    });
  }

  test('writeOwnedFile leaves an identical foreign-looking file alone (no marker needed when equal)', () => {
    fs.mkdirSync(path.join(androidRoot, 'x'), { recursive: true });
    fs.writeFileSync(path.join(androidRoot, 'x', 'a.xml'), 'same');
    assert.equal(writeOwnedFile(androidRoot, path.join('x', 'a.xml'), 'same').changed, false);
  });

  test('writes nothing outside res/xml', () => {
    writeBackupRules(androidRoot);
    assert.deepEqual(fs.readdirSync(path.join(androidRoot, 'app', 'src')), ['main']);
    assert.deepEqual(fs.readdirSync(path.join(androidRoot, 'app', 'src', 'main')), ['res']);
    assert.deepEqual(fs.readdirSync(path.join(androidRoot, 'app', 'src', 'main', 'res')), ['xml']);
  });
});

describe('setNoBackup', () => {
  test('sets the three attributes on a bare application', () => {
    const warns = [];
    const m = setNoBackup(app({}), (w) => warns.push(w));
    assert.deepEqual(m.manifest.application[0].$, {
      'android:name': '.MainApplication',
      'android:allowBackup': 'false',
      'android:fullBackupContent': BACKUP_RULES_REF,
      'android:dataExtractionRules': EXTRACTION_RULES_REF,
    });
    assert.deepEqual(warns, []);
  });

  test("Expo's default allowBackup=true is replaced without a warning", () => {
    const warns = [];
    const m = setNoBackup(app({ 'android:allowBackup': 'true' }), (w) => warns.push(w));
    assert.equal(m.manifest.application[0].$['android:allowBackup'], 'false');
    assert.deepEqual(warns, []);
  });

  test("expo-secure-store's rules are replaced, with a warning each", () => {
    const warns = [];
    const m = setNoBackup(
      app({
        'android:fullBackupContent': '@xml/secure_store_backup_rules',
        'android:dataExtractionRules': '@xml/secure_store_data_extraction_rules',
      }),
      (w) => warns.push(w)
    );
    const a = m.manifest.application[0].$;
    assert.equal(a['android:fullBackupContent'], BACKUP_RULES_REF);
    assert.equal(a['android:dataExtractionRules'], EXTRACTION_RULES_REF);
    assert.equal(warns.length, 2);
    assert.ok(warns.every((w) => w.startsWith(`[${PLUGIN_NAME}] replaced`)));
  });

  test('is idempotent and silent on a second run', () => {
    const warns = [];
    const m = setNoBackup(app({}), (w) => warns.push(w));
    const once = JSON.stringify(m);
    setNoBackup(m, (w) => warns.push(w));
    assert.equal(JSON.stringify(m), once);
    assert.deepEqual(warns, []);
  });

  test('throws without an <application>', () => {
    assert.throws(() => setNoBackup({ manifest: { $: {} } }, () => {}));
  });
});

describe('plugin default export (config plugin)', () => {
  test('registers android manifest + dangerous mods, no ios mod, sets android.allowBackup false', () => {
    const config = plugin({ name: 'x', slug: 'x', android: { package: 'p', allowBackup: true } });
    assert.equal(config.name, 'x');
    assert.equal(config.android.package, 'p');
    assert.equal(config.android.allowBackup, false);
    assert.equal(typeof config.mods.android.manifest, 'function');
    assert.equal(typeof config.mods.android.dangerous, 'function');
    assert.equal(config.mods.ios, undefined);
  });

  test('running the dangerous mod writes both files under platformProjectRoot', async () => {
    const config = plugin({ name: 'x', slug: 'x' });
    const result = await config.mods.android.dangerous({
      ...config,
      modRequest: {
        projectRoot: tmp,
        platformProjectRoot: androidRoot,
        platform: 'android',
        modName: 'dangerous',
        introspect: false,
      },
    });
    assert.equal(result.name, 'x');
    assert.equal(fs.readFileSync(backupFile(), 'utf8'), buildFullBackupContent());
    assert.equal(fs.readFileSync(extractionFile(), 'utf8'), buildDataExtractionRules());
  });

  test('running the manifest mod sets the attributes', async () => {
    const config = plugin({ name: 'x', slug: 'x' });
    const result = await config.mods.android.manifest({
      ...config,
      modResults: app({ 'android:allowBackup': 'true' }),
      modRequest: { platform: 'android', modName: 'manifest', introspect: false },
    });
    assert.deepEqual(guard.manifestAttrProblems(result.modResults.manifest.application[0].$), []);
  });
});
