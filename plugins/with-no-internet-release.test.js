/**
 * Tests for plugins/with-no-internet-release.js, run with the built-in runner:
 *   node --test plugins/with-no-internet-release.test.js      (or: npm run test:release-manifest)
 * No network, no `expo prebuild`. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const plugin = require('./with-no-internet-release.js');
const guard = require('../scripts/check-release-manifest.js');

const {
  buildReleaseManifest,
  writeReleaseManifest,
  RELEASE_REMOVED_PERMISSIONS,
  RELEASE_MANIFEST_PATH,
  MARKER,
  PLUGIN_NAME,
} = plugin;

let tmp;
let androidRoot;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'no-internet-test-'));
  androidRoot = path.join(tmp, 'android');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const releaseFile = () => path.join(androidRoot, 'app', 'src', 'release', 'AndroidManifest.xml');

describe('buildReleaseManifest', () => {
  const xml = buildReleaseManifest();

  test('is well-formed XML with the tools namespace and the marker', () => {
    assert.equal(guard.xmlStructureProblem(xml), null);
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
    assert.ok(xml.includes('xmlns:tools="http://schemas.android.com/tools"'));
    assert.ok(xml.includes(MARKER));
    assert.ok(xml.endsWith('\n'));
  });

  test('has exactly one remove line per permission, all eight present', () => {
    assert.equal(RELEASE_REMOVED_PERMISSIONS.length, 8);
    assert.equal(new Set(RELEASE_REMOVED_PERMISSIONS).size, 8);
    const lines = xml.split('\n').filter((l) => l.includes('<uses-permission'));
    assert.equal(lines.length, 8);
    for (const name of RELEASE_REMOVED_PERMISSIONS) {
      const matching = lines.filter((l) => l.includes(`android:name="${name}"`));
      assert.equal(matching.length, 1, name);
      assert.match(matching[0], /tools:node="remove"/);
    }
    assert.equal(lines.filter((l) => /tools:node="remove"/.test(l)).length, 8);
  });

  test('MARKER is the first child line inside <manifest>', () => {
    const lines = xml.split('\n');
    const end = lines.findIndex((l) => l.endsWith('>') && lines.indexOf(l) >= 1);
    assert.match(lines[0], /^<\?xml/);
    assert.ok(lines[1].startsWith('<manifest'));
    assert.equal(lines[end + 1].trim(), MARKER);
  });

  test('is deterministic', () => {
    assert.equal(buildReleaseManifest(), buildReleaseManifest());
  });

  test('accepts a custom permission list', () => {
    const custom = buildReleaseManifest(['android.permission.FOO']);
    assert.equal((custom.match(/<uses-permission/g) || []).length, 1);
    assert.ok(custom.includes('android.permission.FOO'));
  });

  test('passes the guard manifestProblems check', () => {
    assert.deepEqual(guard.manifestProblems(xml), []);
  });
});

describe('RELEASE_REMOVED_PERMISSIONS', () => {
  test('equals the guard EXPECTED_REMOVED as sets', () => {
    assert.deepEqual(new Set(RELEASE_REMOVED_PERMISSIONS), new Set(guard.EXPECTED_REMOVED));
  });
  test('includes INTERNET', () => {
    assert.ok(RELEASE_REMOVED_PERMISSIONS.includes('android.permission.INTERNET'));
  });
  test('RELEASE_MANIFEST_PATH is app/src/release/AndroidManifest.xml', () => {
    assert.equal(RELEASE_MANIFEST_PATH, path.join('app', 'src', 'release', 'AndroidManifest.xml'));
  });
});

describe('writeReleaseManifest', () => {
  test('fresh write: changed true, file at android/app/src/release', () => {
    const r = writeReleaseManifest(androidRoot);
    assert.equal(r.changed, true);
    assert.equal(r.file, releaseFile());
    assert.equal(fs.readFileSync(r.file, 'utf8'), buildReleaseManifest());
  });

  test('second run: changed false, byte-identical content', () => {
    writeReleaseManifest(androidRoot);
    const before = fs.readFileSync(releaseFile());
    const r = writeReleaseManifest(androidRoot);
    assert.equal(r.changed, false);
    assert.ok(before.equals(fs.readFileSync(releaseFile())));
  });

  test('a stale file with the marker is overwritten', () => {
    fs.mkdirSync(path.dirname(releaseFile()), { recursive: true });
    fs.writeFileSync(releaseFile(), `<manifest>\n${MARKER}\n<!-- old -->\n</manifest>\n`);
    const r = writeReleaseManifest(androidRoot);
    assert.equal(r.changed, true);
    assert.equal(fs.readFileSync(releaseFile(), 'utf8'), buildReleaseManifest());
  });

  test('a CRLF copy of a marked file is rewritten (changed: true)', () => {
    fs.mkdirSync(path.dirname(releaseFile()), { recursive: true });
    fs.writeFileSync(releaseFile(), buildReleaseManifest().replace(/\n/g, '\r\n'));
    const r = writeReleaseManifest(androidRoot);
    assert.equal(r.changed, true);
    assert.equal(fs.readFileSync(releaseFile(), 'utf8'), buildReleaseManifest());
  });

  test('a foreign file without the marker throws and is left unmodified', () => {
    const foreign = '<manifest>\n  <!-- hand written -->\n</manifest>\n';
    fs.mkdirSync(path.dirname(releaseFile()), { recursive: true });
    fs.writeFileSync(releaseFile(), foreign);
    assert.throws(
      () => writeReleaseManifest(androidRoot),
      (err) => {
        assert.match(err.message, /RELEASE_REMOVED_PERMISSIONS/);
        assert.ok(err.message.includes(PLUGIN_NAME));
        assert.ok(err.message.includes(releaseFile()));
        return true;
      }
    );
    assert.equal(fs.readFileSync(releaseFile(), 'utf8'), foreign);
  });

  test('writes nothing under src/main or src/debug', () => {
    writeReleaseManifest(androidRoot);
    const src = path.join(androidRoot, 'app', 'src');
    assert.deepEqual(fs.readdirSync(src), ['release']);
    assert.equal(fs.existsSync(path.join(src, 'main')), false);
    assert.equal(fs.existsSync(path.join(src, 'debug')), false);
  });
});

describe('plugin default export (config plugin)', () => {
  test('registers an android dangerous mod and keeps the config', () => {
    const config = plugin({ name: 'x', slug: 'x' });
    assert.equal(config.name, 'x');
    assert.equal(typeof config.mods.android.dangerous, 'function');
  });

  test('does not register an ios mod', () => {
    const config = plugin({ name: 'x', slug: 'x' });
    assert.equal(config.mods.ios, undefined);
  });

  test('running the mod writes the release manifest under platformProjectRoot', async () => {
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
    assert.equal(fs.readFileSync(releaseFile(), 'utf8'), buildReleaseManifest());
    assert.equal(fs.existsSync(path.join(androidRoot, 'app', 'src', 'main')), false);
  });
});
