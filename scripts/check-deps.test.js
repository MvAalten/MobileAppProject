/**
 * Tests for scripts/check-deps.js, run with the built-in runner:
 *   node --test scripts/check-deps.test.js      (or: npm run test:deps)
 * No dependencies, no network. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cd = require('./check-deps.js');

const SCRIPT = path.join(__dirname, 'check-deps.js');

describe('checkLicense: simple ids', () => {
  for (const id of ['MIT', 'Apache-2.0', 'ISC', '0BSD', 'BlueOak-1.0.0', 'MPL-2.0']) {
    test(`accepts ${id}`, () => assert.equal(cd.checkLicense(id).ok, true));
  }
  test('is case-insensitive and trims', () => {
    assert.equal(cd.checkLicense('  mit ').ok, true);
    assert.equal(cd.checkLicense('apache-2.0').ok, true);
  });
  test('rejects licenses off the allowlist', () => {
    for (const id of ['GPL-3.0', 'AGPL-3.0-only', 'CC-BY-4.0', 'WTFPL']) {
      const r = cd.checkLicense(id);
      assert.equal(r.ok, false, id);
      assert.match(r.reason, /not allowed/);
    }
  });
});

describe('license allowlist (literal)', () => {
  for (const id of [
    'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD',
    'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'MPL-2.0',
  ]) {
    test(`accepts ${id}`, () => assert.equal(cd.checkLicense(id).ok, true));
  }
});

describe('checkLicense: SPDX expressions', () => {
  test('OR needs one allowed option', () => {
    assert.equal(cd.checkLicense('MIT OR GPL-3.0').ok, true);
    assert.equal(cd.checkLicense('GPL-3.0 OR MIT').ok, true);
    assert.equal(cd.checkLicense('GPL-3.0 OR AGPL-3.0').ok, false);
  });
  test('AND needs all options', () => {
    assert.equal(cd.checkLicense('MIT AND ISC').ok, true);
    assert.equal(cd.checkLicense('MIT AND GPL-3.0').ok, false);
  });
  test('AND binds tighter than OR', () => {
    // MIT OR GPL AND GPL  ==  MIT OR (GPL AND GPL) -> true
    assert.equal(cd.checkLicense('MIT OR GPL-3.0 AND GPL-3.0').ok, true);
    // GPL AND GPL OR MIT == (GPL AND GPL) OR MIT -> true
    assert.equal(cd.checkLicense('GPL-3.0 AND GPL-3.0 OR MIT').ok, true);
    // GPL OR MIT AND GPL == GPL OR (MIT AND GPL) -> false
    assert.equal(cd.checkLicense('GPL-3.0 OR MIT AND GPL-3.0').ok, false);
    const tree = cd.parseLicenseExpression('A OR B AND C');
    assert.equal(tree.type, 'or');
    assert.equal(tree.right.type, 'and');
  });
  test('parentheses override precedence', () => {
    assert.equal(cd.checkLicense('(MIT OR GPL-3.0) AND GPL-3.0').ok, false);
    assert.equal(cd.checkLicense('(MIT OR GPL-3.0) AND ISC').ok, true);
    assert.equal(cd.checkLicense('(MIT)').ok, true);
    assert.equal(cd.checkLicense('((MIT OR ISC))').ok, true);
  });
  test('operators are case-insensitive', () => {
    assert.equal(cd.checkLicense('mit or gpl-3.0').ok, true);
    assert.equal(cd.checkLicense('mit and gpl-3.0').ok, false);
  });
});

describe('checkLicense: WITH exceptions', () => {
  test('allowed license WITH an exception is accepted', () => {
    assert.equal(cd.checkLicense('Apache-2.0 WITH LLVM-exception').ok, true);
  });
  test('disallowed license WITH an exception is still rejected', () => {
    assert.equal(cd.checkLicense('GPL-3.0 WITH Classpath-exception-2.0').ok, false);
  });
  test('the exception must look like an exception, not a license', () => {
    const r = cd.checkLicense('MIT WITH ISC');
    assert.equal(r.ok, false);
    assert.match(r.reason, /not a license exception/);
    assert.equal(cd.checkLicense('MIT WITH Foo').ok, false);
  });
  test('missing exception after WITH is a syntax error', () => {
    assert.equal(cd.checkLicense('MIT WITH').ok, false);
    assert.equal(cd.checkLicense('MIT WITH AND ISC').ok, false);
  });
  test('isExceptionId', () => {
    assert.equal(cd.isExceptionId('LLVM-exception'), true);
    assert.equal(cd.isExceptionId('Classpath-exception-2.0'), true);
    assert.equal(cd.isExceptionId('MIT'), false);
    assert.equal(cd.isExceptionId('Foo'), false);
  });
});

describe('checkLicense: rejected forms', () => {
  test('"+" (or later) is rejected, even on allowed ids', () => {
    assert.equal(cd.checkLicense('MIT+').ok, false);
    assert.equal(cd.checkLicense('Apache-2.0+').ok, false);
    assert.equal(cd.checkLicense('MIT OR Apache-2.0+').ok, true); // MIT alone is enough
    assert.equal(cd.checkLicense('MIT AND ISC+').ok, false);
  });
  test('UNLICENSED', () => {
    const r = cd.checkLicense('UNLICENSED');
    assert.equal(r.ok, false);
    assert.match(r.reason, /UNLICENSED/);
    assert.equal(cd.checkLicense('unlicensed').ok, false);
  });
  test('Unlicense (the public-domain license) is different from UNLICENSED and accepted', () => {
    assert.equal(cd.checkLicense('Unlicense').ok, true);
  });
  test('SEE LICENSE IN', () => {
    for (const s of ['SEE LICENSE IN LICENSE.md', 'SEE LICENCE IN foo', 'see license in x']) {
      const r = cd.checkLicense(s);
      assert.equal(r.ok, false, s);
      assert.match(r.reason, /custom license file/);
    }
  });
  test('LicenseRef-* is rejected', () => {
    assert.equal(cd.checkLicense('LicenseRef-Custom').ok, false);
    assert.equal(cd.checkLicense('MIT AND LicenseRef-Custom').ok, false);
  });
  test('empty, missing and wrong types', () => {
    for (const v of ['', '   ', undefined, null, 42, {}, []]) {
      const r = cd.checkLicense(v);
      assert.equal(r.ok, false, String(v));
      assert.match(r.reason, /missing license/);
    }
  });
  test('unparsable expressions', () => {
    for (const s of ['MIT OR', 'AND MIT', 'MIT AND OR ISC', '(MIT', 'MIT)', 'MIT ISC', '()', 'MIT OR (']) {
      const r = cd.checkLicense(s);
      assert.equal(r.ok, false, s);
      assert.match(r.reason, /unknown license/);
    }
  });
});

describe('checkLicense: legacy shapes', () => {
  test('{ type } objects', () => {
    assert.equal(cd.checkLicense({ type: 'MIT', url: 'x' }).ok, true);
    assert.equal(cd.checkLicense({ type: 'GPL-3.0' }).ok, false);
  });
  test('arrays are AND', () => {
    assert.equal(cd.checkLicense([{ type: 'MIT' }, { type: 'Apache-2.0' }]).ok, true);
    assert.equal(cd.checkLicense([{ type: 'MIT' }, { type: 'GPL-3.0' }]).ok, false);
    assert.equal(cd.checkLicense(['MIT', 'ISC']).ok, true);
  });
});

describe('license exceptions', () => {
  const pkg = (license) => ({ name: 'caniuse-lite', version: '1.0.0', license, installed: false });

  test('caniuse-lite is allowed with exactly CC-BY-4.0', () => {
    assert.equal(cd.checkPackages([pkg('CC-BY-4.0')]).problems.length, 0);
  });
  test('any other license on caniuse-lite is judged normally', () => {
    for (const l of ['CC-BY-3.0', 'cc-by-4.0', 'CC-BY-4.0 ', '(CC-BY-4.0)', 'CC-BY-4.0 OR GPL-3.0', 'GPL-3.0']) {
      assert.equal(cd.checkPackages([pkg(l)]).problems.length, 1, l);
    }
    assert.equal(cd.checkPackages([pkg('MIT')]).problems.length, 0);
  });
  test('CC-BY-4.0 is not allowed for other packages', () => {
    const r = cd.checkPackages([{ name: 'other', version: '1.0.0', license: 'CC-BY-4.0', installed: false }]);
    assert.equal(r.problems[0].kind, 'license');
  });
});

describe('isBanned', () => {
  test('matches plain, scoped and nested names', () => {
    assert.equal(cd.isBanned('firebase'), 'firebase');
    assert.equal(cd.isBanned('@react-native-firebase/app'), 'firebase');
    assert.equal(cd.isBanned('@sentry/react-native'), 'sentry');
    assert.equal(cd.isBanned('sentry-expo'), 'sentry');
    assert.equal(cd.isBanned('expo-updates'), 'expo-updates');
    assert.equal(cd.isBanned('expo-updates-interface'), 'expo-updates');
    assert.equal(cd.isBanned('Firebase'), 'firebase');
    assert.equal(cd.isBanned('react-ga4'), 'react-ga4');
    assert.equal(cd.isBanned('@segment/analytics-react-native') !== null, true);
  });
  test('google bans @expo-google-fonts/*', () => {
    assert.equal(cd.isBanned('@expo-google-fonts/inter'), 'google');
  });
  test('multi-word patterns need consecutive words', () => {
    assert.equal(cd.isBanned('expo-insights'), 'expo-insights');
    assert.equal(cd.isBanned('expo'), null);
    assert.equal(cd.isBanned('insights'), null);
    assert.equal(cd.isBanned('tracking-expo'), null);
  });
  test('no false positives on partial words', () => {
    for (const name of [
      '@react-native-segmented-control/segmented-control',
      'pragmas',
      'react-native',
      'expo-router',
      'expo-status-bar',
      'react-native-gesture-handler',
      'firebaseui',
    ]) {
      assert.equal(cd.isBanned(name), null, name);
    }
  });
  test('the current banned list has no duplicates', () => {
    assert.equal(new Set(cd.BANNED_PATTERNS).size, cd.BANNED_PATTERNS.length);
  });
  // Literal names from docs/decisions.md and the ticket; deliberately not derived from BANNED_PATTERNS.
  for (const name of [
    'google', 'googleapis', 'googlemaps', 'google-analytics', 'google-services',
    'google-mobile-ads', 'gcp', 'firebase', 'play-services', 'gms', 'admob',
    'sentry', 'bugsnag', 'crashlytics', 'analytics', 'segment', 'amplitude', 'mixpanel',
    'posthog', 'datadog', 'newrelic', 'appcenter', 'applicationinsights', 'logrocket',
    'rollbar', 'onesignal', 'gtag', 'react-ga', 'react-ga4', 'expo-insights',
    'expo-tracking-transparency', 'expo-updates', 'code-push',
  ]) {
    test(`bans ${name}`, () => assert.ok(cd.isBanned(name)));
  }
});

describe('helpers', () => {
  test('nameFromLockPath', () => {
    assert.equal(cd.nameFromLockPath('node_modules/foo'), 'foo');
    assert.equal(cd.nameFromLockPath('node_modules/@s/foo'), '@s/foo');
    assert.equal(cd.nameFromLockPath('node_modules/a/node_modules/b'), 'b');
    assert.equal(cd.nameFromLockPath('node_modules/a/node_modules/@s/b'), '@s/b');
    assert.equal(cd.nameFromLockPath('packages/local'), 'packages/local');
  });
  test('aliasTarget', () => {
    assert.equal(cd.aliasTarget('npm:bar@^1.0.0'), 'bar');
    assert.equal(cd.aliasTarget('npm:@s/b@^1'), '@s/b');
    assert.equal(cd.aliasTarget('npm:bar'), 'bar');
    assert.equal(cd.aliasTarget('^1.0.0'), null);
    assert.equal(cd.aliasTarget(undefined), null);
    assert.equal(cd.aliasTarget(5), null);
  });
  test('licenseOf', () => {
    assert.equal(cd.licenseOf({ license: 'MIT' }), 'MIT');
    assert.deepEqual(cd.licenseOf({ licenses: [{ type: 'MIT' }] }), [{ type: 'MIT' }]);
    assert.equal(cd.licenseOf({ license: '', licenses: 'ISC' }), 'ISC');
    assert.equal(cd.licenseOf({}), undefined);
    assert.equal(cd.licenseOf(null), undefined);
  });
});

describe('checkRootDependencies', () => {
  const lock = (deps) => ({ packages: { '': { dependencies: deps } } });
  test('no drift', () => {
    assert.deepEqual(cd.checkRootDependencies({ dependencies: { a: '^1' } }, lock({ a: '^1' })), []);
    assert.deepEqual(cd.checkRootDependencies({}, lock(undefined)), []);
  });
  test('version drift, added and removed dependencies', () => {
    const diffs = cd.checkRootDependencies(
      { dependencies: { a: '^2', b: '^1' } },
      lock({ a: '^1', c: '^1' })
    );
    assert.equal(diffs.length, 3);
    assert.ok(diffs.some((d) => d.startsWith('a: package.json has ^2') && d.includes('^1')));
    assert.ok(diffs.some((d) => d.startsWith('b:') && d.includes('package-lock.json has (none)')));
    assert.ok(diffs.some((d) => d.startsWith('c:') && d.includes('package.json has (none)')));
  });
  test('devDependencies are ignored', () => {
    assert.deepEqual(
      cd.checkRootDependencies({ dependencies: {}, devDependencies: { x: '1' } }, lock({})),
      []
    );
  });
  test('lockfile without a root entry', () => {
    const diffs = cd.checkRootDependencies({ dependencies: {} }, { packages: {} });
    assert.equal(diffs.length, 1);
    assert.match(diffs[0], /no root entry/);
  });
});

describe('collectPackages', () => {
  const find = (pkgs, p) => pkgs.find((x) => x.path === p);

  test('skips root, dev and link entries; keeps prod and devOptional', () => {
    const pkgs = cd.collectPackages({
      packages: {
        '': { dependencies: {} },
        'node_modules/prod': { version: '1.0.0', license: 'MIT' },
        'node_modules/devonly': { version: '1.0.0', license: 'MIT', dev: true },
        'node_modules/devopt': { version: '1.0.0', license: 'MIT', devOptional: true },
        'node_modules/linked': { resolved: 'packages/x', link: true },
      },
    });
    assert.deepEqual(pkgs.map((p) => p.path).sort(), ['node_modules/devopt', 'node_modules/prod']);
  });

  test('devOptional packages are license-checked', () => {
    const pkgs = cd.collectPackages({
      packages: { 'node_modules/x': { version: '1.0.0', license: 'GPL-3.0', devOptional: true } },
    });
    assert.equal(cd.checkPackages(pkgs).problems[0].kind, 'license');
  });

  test('nested node_modules paths give the inner name', () => {
    const pkgs = cd.collectPackages({
      packages: {
        'node_modules/a/node_modules/@s/b': { version: '2.0.0', license: 'MIT' },
      },
    });
    assert.equal(pkgs[0].name, '@s/b');
    assert.deepEqual(pkgs[0].names, ['@s/b']);
    assert.equal(pkgs[0].version, '2.0.0');
    assert.equal(pkgs[0].installed, false);
  });

  test('a nested banned package is found', () => {
    const pkgs = cd.collectPackages({
      packages: { 'node_modules/a/node_modules/firebase': { version: '1.0.0', license: 'MIT' } },
    });
    const r = cd.checkPackages(pkgs);
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].kind, 'banned');
  });

  test('uninstalled optional package without license is unverified but still ban-checked', () => {
    const pkgs = cd.collectPackages({
      packages: {
        'node_modules/@esbuild/linux-x64': { version: '1.0.0', optional: true },
        'node_modules/@sentry/native-fake': { version: '1.0.0', optional: true },
      },
    });
    const r = cd.checkPackages(pkgs);
    assert.deepEqual(r.unverified.map((u) => u.name), ['@esbuild/linux-x64', '@sentry/native-fake']);
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].kind, 'banned');
    assert.equal(r.checked, 2);
  });

  test('uninstalled non-optional package without license fails as missing', () => {
    const r = cd.checkPackages(
      cd.collectPackages({ packages: { 'node_modules/x': { version: '1.0.0' } } })
    );
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].kind, 'missing');
  });

  test('uninstalled package is judged on the lockfile license', () => {
    const ok = cd.checkPackages(
      cd.collectPackages({ packages: { 'node_modules/x': { version: '1', license: 'MIT' } } })
    );
    assert.equal(ok.problems.length, 0);
    const bad = cd.checkPackages(
      cd.collectPackages({ packages: { 'node_modules/x': { version: '1', license: 'GPL-3.0' } } })
    );
    assert.equal(bad.problems[0].kind, 'license');
  });

  test('installed package: lockfile MIT but manifest GPL fails', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0', license: 'MIT' } } };
    const r = cd.checkPackages(
      cd.collectPackages(lockfile, () => ({ name: 'x', version: '1.0.0', license: 'GPL-3.0' }))
    );
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0].message, /installed package\.json/);
  });

  test('installed package: manifest MIT but lockfile GPL fails', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0', license: 'GPL-3.0' } } };
    const r = cd.checkPackages(
      cd.collectPackages(lockfile, () => ({ name: 'x', license: 'MIT' }))
    );
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0].message, /package-lock\.json/);
  });

  test('installed package: differing text but both allowed passes', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0', license: 'MIT' } } };
    const r = cd.checkPackages(
      cd.collectPackages(lockfile, () => ({ name: 'x', license: '(MIT)' }))
    );
    assert.equal(r.problems.length, 0);
  });

  test('installed package: legacy manifest licenses array works', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0', license: 'MIT' } } };
    const r = cd.checkPackages(
      cd.collectPackages(lockfile, () => ({ name: 'x', licenses: [{ type: 'MIT' }] }))
    );
    assert.equal(r.problems.length, 0);
  });

  test('installed package: license missing in lockfile fails', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0' } } };
    const r = cd.checkPackages(cd.collectPackages(lockfile, () => ({ name: 'x', license: 'MIT' })));
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0].message, /missing license/);
  });

  test('installed package: license missing in manifest fails (optional too)', () => {
    const lockfile = {
      packages: { 'node_modules/x': { version: '1.0.0', license: 'MIT', optional: true } },
    };
    const r = cd.checkPackages(cd.collectPackages(lockfile, () => ({ name: 'x' })));
    assert.equal(r.problems.length, 1);
    assert.equal(r.unverified.length, 0);
  });

  test('installed manifest without a name is a violation', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0', license: 'MIT' } } };
    const r = cd.checkPackages(cd.collectPackages(lockfile, () => ({ license: 'MIT' })));
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].kind, 'manifest');
  });

  test('manifest name is ban-checked (path name harmless, manifest banned)', () => {
    const lockfile = { packages: { 'node_modules/x': { version: '1.0.0', license: 'MIT' } } };
    const r = cd.checkPackages(
      cd.collectPackages(lockfile, () => ({ name: 'firebase', license: 'MIT' }))
    );
    assert.equal(r.problems.some((p) => p.kind === 'banned'), true);
  });

  test('lockfile "name" field (alias target) is ban-checked', () => {
    const lockfile = {
      packages: { 'node_modules/harmless': { name: 'firebase', version: '1.0.0', license: 'MIT' } },
    };
    const r = cd.checkPackages(cd.collectPackages(lockfile));
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].kind, 'banned');
  });

  test('direct npm: alias target in root dependencies is ban-checked', () => {
    const lockfile = {
      packages: {
        '': { dependencies: { harmless: 'npm:@sentry/browser@^8' } },
        'node_modules/harmless': { version: '8.0.0', license: 'MIT' },
      },
    };
    const pkg = find(cd.collectPackages(lockfile), 'node_modules/harmless');
    assert.ok(pkg.names.includes('@sentry/browser'));
    const r = cd.checkPackages([pkg]);
    assert.equal(r.problems[0].kind, 'banned');
  });

  test('npm: alias is only applied to top-level paths', () => {
    const lockfile = {
      packages: {
        '': { dependencies: { harmless: 'npm:firebase@1' } },
        'node_modules/a/node_modules/harmless': { version: '1.0.0', license: 'MIT' },
      },
    };
    const pkgs = cd.collectPackages(lockfile);
    assert.deepEqual(pkgs[0].names, ['harmless']);
  });

  test('readManifest receives the lockfile path', () => {
    const seen = [];
    cd.collectPackages(
      { packages: { 'node_modules/a/node_modules/b': { version: '1', license: 'MIT' } } },
      (p) => (seen.push(p), null)
    );
    assert.deepEqual(seen, ['node_modules/a/node_modules/b']);
  });

  test('empty lockfile', () => {
    assert.deepEqual(cd.collectPackages({}), []);
    assert.deepEqual(cd.collectPackages(null), []);
  });
});

describe('checkPackages / formatReport', () => {
  test('deduplicates by path or name@version', () => {
    const p = { name: 'x', version: '1', license: 'MIT', installed: false };
    assert.equal(cd.checkPackages([p, { ...p }]).checked, 1);
    assert.equal(cd.checkPackages([{ ...p, path: 'a' }, { ...p, path: 'b' }]).checked, 2);
  });
  test('formatReport summarises and lists problems', () => {
    const report = cd.checkPackages([
      { name: 'good', version: '1', license: 'MIT', installed: false },
      { name: 'bad', version: '2', license: 'GPL-3.0', installed: false },
      { name: 'opt', version: '3', installed: false, optional: true },
    ]);
    const text = cd.formatReport(report);
    assert.match(text, /3 production packages checked, 1 unverified, 1 problem/);
    assert.match(text, /\[license\] bad@2/);
    assert.match(text, /opt@3/);
    assert.match(text, /Allowed licenses:/);
  });
  test('clean report has no Problems section', () => {
    const text = cd.formatReport(cd.checkPackages([{ name: 'a', version: '1', license: 'MIT', installed: false }]));
    assert.doesNotMatch(text, /Problems:/);
  });
});

describe('CLI', () => {
  /** Copies the script into a temp project (it resolves the root as its parent dir) and runs it. */
  function runIn(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-deps-'));
    try {
      fs.mkdirSync(path.join(root, 'scripts'));
      fs.copyFileSync(SCRIPT, path.join(root, 'scripts', 'check-deps.js'));
      for (const [rel, content] of Object.entries(files)) {
        const file = path.join(root, ...rel.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
      }
      return spawnSync(process.execPath, [path.join(root, 'scripts', 'check-deps.js')], {
        encoding: 'utf8',
        timeout: 30000,
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  const pkgJson = { name: 'fixture', dependencies: { good: '^1.0.0' } };
  const lockWith = (extra = {}) => ({
    lockfileVersion: 3,
    packages: {
      '': { name: 'fixture', dependencies: { good: '^1.0.0' } },
      'node_modules/good': { version: '1.0.0', license: 'MIT' },
      ...extra,
    },
  });
  const manifest = (license) => ({ name: 'good', version: '1.0.0', license });

  test('exit 0 when everything is fine', () => {
    const r = runIn({
      'package.json': pkgJson,
      'package-lock.json': lockWith(),
      'node_modules/good/package.json': manifest('MIT'),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 production packages checked/);
  });

  test('exit 1 on a disallowed license in the installed manifest', () => {
    const r = runIn({
      'package.json': pkgJson,
      'package-lock.json': lockWith(),
      'node_modules/good/package.json': manifest('GPL-3.0'),
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\[license\] good@1\.0\.0/);
  });

  test('exit 1 on a banned package in the lockfile', () => {
    const r = runIn({
      'package.json': pkgJson,
      'package-lock.json': lockWith({
        'node_modules/firebase': { version: '1.0.0', license: 'MIT', optional: true },
      }),
      'node_modules/good/package.json': manifest('MIT'),
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\[banned\] firebase/);
  });

  test('exit 1 when package.json and the lockfile disagree', () => {
    const r = runIn({
      'package.json': { dependencies: { good: '^2.0.0' } },
      'package-lock.json': lockWith(),
      'node_modules/good/package.json': manifest('MIT'),
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /disagree/);
  });

  test('exit 1 when an unreadable manifest is treated as nameless', () => {
    const r = runIn({
      'package.json': pkgJson,
      'package-lock.json': lockWith(),
      'node_modules/good/package.json': '{ not json',
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\[manifest\].*no "name"/);
  });

  test('exit 0 and lists an uninstalled optional package without license as unverified', () => {
    const r = runIn({
      'package.json': pkgJson,
      'package-lock.json': lockWith({
        'node_modules/@esbuild/other-os': { version: '1.0.0', optional: true },
      }),
      'node_modules/good/package.json': manifest('MIT'),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Unverified/);
    assert.match(r.stdout, /@esbuild\/other-os@1\.0\.0/);
  });

  test('resolves nested lock paths from disk', () => {
    const lock = lockWith({
      'node_modules/a/node_modules/b': { version: '1.0.0', license: 'MIT' },
    });
    const files = {
      'package.json': pkgJson,
      'package-lock.json': lock,
      'node_modules/good/package.json': manifest('MIT'),
    };
    const ok = runIn({
      ...files,
      'node_modules/a/node_modules/b/package.json': { name: 'b', version: '1.0.0', license: 'MIT' },
    });
    assert.equal(ok.status, 0, ok.stderr);
    const bad = runIn({
      ...files,
      'node_modules/a/node_modules/b/package.json': { name: 'b', version: '1.0.0', license: 'GPL-3.0' },
    });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /\[license\] b@1\.0\.0/);
  });

  test('exit 2 when package-lock.json is missing', () => {
    const r = runIn({ 'package.json': pkgJson });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /package-lock\.json is missing/);
  });

  test('exit 2 when package.json is missing or the lockfile is invalid JSON', () => {
    assert.equal(runIn({ 'package-lock.json': lockWith() }).status, 2);
    assert.equal(runIn({ 'package.json': pkgJson, 'package-lock.json': '{ nope' }).status, 2);
  });
});
