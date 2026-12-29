'use strict';
// Tests for the pure parts of scripts/release-smoke.js (no emulator needed).
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { crashLines, inForeground, parseArgs, DEFAULT_APK } = require('./release-smoke');

const PKG = 'com.example.app';

describe('crashLines', () => {
  const sigabrt =
    '12-27 22:52:16.387  3444  3488 F libc    : Fatal signal 6 (SIGABRT), code -1 (SI_QUEUE) in tid 3488 (mqt_v_js), pid 3444 (ample.app)';
  const terminate =
    '12-27 22:52:16.387  3444  3488 E libc++abi: terminating due to uncaught exception of type std::__ndk1::system_error: boom';
  const fatalJava = '12-27 22:52:16.400  3444  3444 E AndroidRuntime: FATAL EXCEPTION: main';
  const debuggerd = `12-27 22:52:16.547  3491  3491 F DEBUG   : pid: 3444, tid: 3488, name: mqt_v_js  >>> ${PKG} <<<`;
  const otherApp = '12-27 22:52:16.600  5000  5000 E AndroidRuntime: FATAL EXCEPTION: main';
  const otherLibc =
    '12-27 22:52:16.600  5001  5002 F libc    : Fatal signal 11 (SIGSEGV) in tid 5002 (worker), pid 5001 (other)';
  const harmless = '12-27 22:52:16.700  3444  3444 I ReactNativeJS: Running "main"';

  it('finds the libc SIGABRT line of the pid', () => {
    assert.deepEqual(crashLines(sigabrt, '3444', PKG), [sigabrt]);
  });

  it('finds the libc "pid N (" form when the line comes from another process', () => {
    const line = '12-27 22:52:16.387  1000  1001 F libc    : Fatal signal 6 (SIGABRT) in tid 3488 (x), pid 3444 (ample.app)';
    assert.deepEqual(crashLines(line, '3444', PKG), [line]);
  });

  it('finds a FATAL EXCEPTION logged by the pid', () => {
    assert.deepEqual(crashLines(fatalJava, '3444', PKG), [fatalJava]);
  });

  it('finds "terminating due to uncaught exception"', () => {
    assert.deepEqual(crashLines(terminate, '3444', PKG), [terminate]);
  });

  it('finds the debuggerd line by package name, also without a pid', () => {
    assert.deepEqual(crashLines(debuggerd, null, PKG), [debuggerd]);
  });

  it('ignores crashes of other apps and harmless lines', () => {
    assert.deepEqual(crashLines([otherApp, otherLibc, harmless].join('\n'), '3444', PKG), []);
  });

  it('does not match a pid that only starts with the app pid', () => {
    const fatal1234 = '12-27 22:52:16.400  1234  1234 E AndroidRuntime: FATAL EXCEPTION: main';
    const libc1234 = '12-27 22:52:16.400  1000  1001 F libc    : Fatal signal 6 (SIGABRT) in tid 1240 (x), pid 1234 (other)';
    assert.deepEqual(crashLines([fatal1234, libc1234].join('\n'), '123', PKG), []);
    assert.deepEqual(crashLines(fatal1234, '1234', PKG), [fatal1234]);
  });

  it('handles CRLF line endings', () => {
    assert.deepEqual(crashLines(`${harmless}\r\n${sigabrt}\r\n`, '3444', PKG), [sigabrt]);
  });
});

describe('inForeground', () => {
  it('is true when the app activity is resumed', () => {
    const dump = `  ResumedActivity: ActivityRecord{1 u0 ${PKG}/.MainActivity t5}`;
    assert.equal(inForeground(dump, PKG), true);
  });

  it('is false when the launcher is resumed', () => {
    const dump = [
      '  ResumedActivity: ActivityRecord{1 u0 com.android.launcher3/.Launcher t1}',
      `  * Task{2 #5 A=${PKG} U=0 visible=false}`,
    ].join('\n');
    assert.equal(inForeground(dump, PKG), false);
  });
});

describe('parseArgs', () => {
  it('has defaults', () => {
    assert.deepEqual(parseArgs([]), { apk: DEFAULT_APK, launches: 10, wait: 6, keepData: false });
  });

  it('reads --launches, --wait, --apk and --keep-data', () => {
    const opts = parseArgs(['--launches', '20', '--wait', '2.5', '--apk', 'x.apk', '--keep-data']);
    assert.equal(opts.launches, 20);
    assert.equal(opts.wait, 2.5);
    assert.equal(opts.keepData, true);
    assert.ok(opts.apk.endsWith('x.apk'));
    assert.equal(opts.error, undefined);
  });

  for (const [name, argv] of [
    ['--launches 0', ['--launches', '0']],
    ['--launches 1.5', ['--launches', '1.5']],
    ['--launches abc', ['--launches', 'abc']],
    ['--wait 0', ['--wait', '0']],
    ['--wait -1', ['--wait', '-1']],
    ['a missing value', ['--launches']],
    ['a flag as value', ['--apk', '--keep-data']],
    ['an unknown flag', ['--fast']],
  ]) {
    it(`returns an error for ${name}, without exiting`, () => {
      const result = parseArgs(argv);
      assert.equal(typeof result.error, 'string');
    });
  }
});
