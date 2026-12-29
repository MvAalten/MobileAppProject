/**
 * Tests for scripts/check-op-sqlite.js, run with the built-in runner:
 *   node --test scripts/check-op-sqlite.test.js      (or: npm run test:op-sqlite)
 * No dependencies, no network. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { main, opSqliteProblems, PACKAGE } = require('./check-op-sqlite.js');

const SCRIPT = path.join(__dirname, 'check-op-sqlite.js');
const REPO_ROOT = path.resolve(__dirname, '..');
const VERSION = '19.0.8';

function goodPkg(overrides = {}) {
  return {
    dependencies: { [PACKAGE]: VERSION },
    'op-sqlite': { sqlcipher: true },
    ...overrides,
  };
}

function goodLock(version = VERSION, rootVersion = VERSION) {
  return {
    packages: {
      '': { dependencies: { [PACKAGE]: rootVersion } },
      [`node_modules/${PACKAGE}`]: { version },
    },
  };
}

function withDep(version) {
  return goodPkg({ dependencies: { [PACKAGE]: version } });
}

describe('opSqliteProblems: valid', () => {
  test('a correct project has no problems', () => {
    assert.deepEqual(opSqliteProblems(goodPkg(), goodLock()), []);
  });

  test('a prerelease exact version is accepted', () => {
    assert.deepEqual(opSqliteProblems(withDep('20.0.0-rc.1'), goodLock('20.0.0-rc.1', '20.0.0-rc.1')), []);
  });
});

describe('opSqliteProblems: the "op-sqlite" block', () => {
  test('missing block', () => {
    const pkg = goodPkg();
    delete pkg['op-sqlite'];
    const problems = opSqliteProblems(pkg, goodLock());
    assert.equal(problems.length, 1);
    assert.match(problems[0], /no "op-sqlite" block/);
  });

  for (const [name, value] of [
    ['null', null],
    ['an array', [{ sqlcipher: true }]],
    ['a string', 'sqlcipher'],
    ['sqlcipher false', { sqlcipher: false }],
    ['sqlcipher as a string', { sqlcipher: 'true' }],
    ['an empty object', {}],
    ['an extra key turso', { sqlcipher: true, turso: true }],
    ['an extra key libsql', { sqlcipher: true, libsql: true }],
    ['libsql instead of sqlcipher', { libsql: true }],
  ]) {
    test(`rejects ${name}`, () => {
      const problems = opSqliteProblems(goodPkg({ 'op-sqlite': value }), goodLock());
      assert.equal(problems.length, 1, JSON.stringify(problems));
      assert.match(problems[0], /must be exactly \{"sqlcipher":true\}/);
    });
  }
});

describe('opSqliteProblems: dependency version', () => {
  test('missing dependency stops early with one problem', () => {
    const problems = opSqliteProblems({ 'op-sqlite': { sqlcipher: true } }, goodLock());
    assert.equal(problems.length, 1);
    assert.match(problems[0], /has no @op-engineering\/op-sqlite/);
  });

  for (const range of ['^19.0.8', '~19.0.8', '>=19.0.8', '19', '19.0', 'latest', '*', '19.0.x']) {
    test(`rejects the range "${range}"`, () => {
      const problems = opSqliteProblems(withDep(range), goodLock(range, range));
      assert.equal(problems.length, 1, JSON.stringify(problems));
      assert.match(problems[0], /exact version/);
      assert.ok(problems[0].includes(`"${range}"`));
    });
  }

  test('a ^ range that also mismatches the lock reports each problem', () => {
    const problems = opSqliteProblems(withDep('^19.0.8'), goodLock());
    assert.equal(problems.length, 3);
  });
});

describe('opSqliteProblems: package-lock.json', () => {
  test('root dependency mismatch', () => {
    const problems = opSqliteProblems(goodPkg(), goodLock(VERSION, '^19.0.8'));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /root dependency/);
    assert.match(problems[0], /Run npm install/);
  });

  test('installed version mismatch', () => {
    const problems = opSqliteProblems(goodPkg(), goodLock('19.0.7'));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /locks @op-engineering\/op-sqlite at "19\.0\.7"/);
  });

  test('missing installed entry', () => {
    const lock = goodLock();
    delete lock.packages[`node_modules/${PACKAGE}`];
    const problems = opSqliteProblems(goodPkg(), lock);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /locks @op-engineering\/op-sqlite at "undefined"/);
  });

  test('missing root entry', () => {
    const lock = goodLock();
    delete lock.packages[''];
    const problems = opSqliteProblems(goodPkg(), lock);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /root dependency/);
  });

  for (const [name, lock] of [
    ['an empty lock', {}],
    ['a lock without packages', { lockfileVersion: 3 }],
    ['null', null],
  ]) {
    test(`${name}: both lock problems, no crash`, () => {
      const problems = opSqliteProblems(goodPkg(), lock);
      assert.equal(problems.length, 2);
    });
  }
});

describe('main({ root })', () => {
  let dir;
  let errors;
  let logs;
  let origError;
  let origLog;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-op-sqlite-'));
    errors = [];
    logs = [];
    origError = console.error;
    origLog = console.log;
    console.error = (...args) => errors.push(args.join(' '));
    console.log = (...args) => logs.push(args.join(' '));
  });

  afterEach(() => {
    console.error = origError;
    console.log = origLog;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const write = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));

  test('exit 0 for a valid project', () => {
    write('package.json', goodPkg());
    write('package-lock.json', goodLock());
    assert.equal(main({ root: dir }), 0);
    assert.match(logs.join('\n'), /OK op-sqlite 19\.0\.8 pinned, built with SQLCipher only/);
    assert.deepEqual(errors, []);
  });

  test('exit 1 with FAIL lines for a bad project', () => {
    write('package.json', goodPkg({ 'op-sqlite': { sqlcipher: true, turso: true } }));
    write('package-lock.json', goodLock());
    assert.equal(main({ root: dir }), 1);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^FAIL /);
    assert.deepEqual(logs, []);
  });

  test('exit 2 when package.json is missing', () => {
    write('package-lock.json', goodLock());
    assert.equal(main({ root: dir }), 2);
    assert.match(errors.join('\n'), /could not read/);
  });

  test('exit 2 when package-lock.json is missing', () => {
    write('package.json', goodPkg());
    assert.equal(main({ root: dir }), 2);
  });

  test('exit 2 when a file is not valid JSON', () => {
    write('package.json', goodPkg());
    fs.writeFileSync(path.join(dir, 'package-lock.json'), '{ not json');
    assert.equal(main({ root: dir }), 2);
  });
});

describe('CLI', () => {
  test('exits 0 on the real repo', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^OK op-sqlite /);
  });

  test('exits 0 when run from another directory', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'check-op-sqlite-cwd-'));
    try {
      const result = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});
