#!/usr/bin/env node
// Release smoke check, used by `make release-smoke`. Not part of `make check`: it needs a
// running Android emulator, which CI does not have.
//
//   node scripts/release-smoke.js [--apk <path>] [--launches <n>] [--wait <seconds>]
//
// Installs the release APK (default android/app/build/outputs/apk/release/app-release.apk)
// on the running emulator and launches the app <n> times (default 10) in each of two rounds:
//
//   fresh     uninstall first, so launch 1 starts with no data (generates the database key)
//             and every later launch reads the existing key and database
//   existing  `adb install -r` over the data from round 1, so every launch reads existing data
//
// Before each launch the app is force-stopped and logcat is cleared. A launch fails if the
// process is not alive <wait> seconds (default 6) after the start, if its pid changed (it
// died and was restarted), or if logcat shows a fatal crash (FATAL EXCEPTION, Fatal signal,
// SIGABRT, an uncaught C++ exception) for the app's process. Exit code 1 if any launch failed.
//
// WARNING: round 1 uninstalls the app, which deletes its data (database and key) on the emulator.
// Plain Node so it works the same on Linux, macOS and Windows.
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { findSdk, tools, sdkEnv, runningEmulator } = require('./android');

const ROOT = path.join(__dirname, '..');
const DEFAULT_APK = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const CRASH_PATTERN = /FATAL EXCEPTION|Fatal signal|SIGABRT|terminating due to uncaught exception|Abort message/;

function parseArgs(argv) {
  const opts = { apk: DEFAULT_APK, launches: 10, wait: 6 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--apk' && value) opts.apk = path.resolve(argv[++i]);
    else if (arg === '--launches' && value) opts.launches = Number(argv[++i]);
    else if (arg === '--wait' && value) opts.wait = Number(argv[++i]);
    else {
      console.error('Usage: node scripts/release-smoke.js [--apk <path>] [--launches <n>] [--wait <seconds>]');
      process.exit(2);
    }
  }
  if (!Number.isInteger(opts.launches) || opts.launches < 1) {
    console.error('--launches must be a whole number of at least 1.');
    process.exit(2);
  }
  if (!Number.isFinite(opts.wait) || opts.wait <= 0) {
    console.error('--wait must be a positive number of seconds.');
    process.exit(2);
  }
  return opts;
}

function appPackage() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  const pkg = app.expo && app.expo.android && app.expo.android.package;
  if (!pkg) {
    console.error('app.json has no expo.android.package.');
    process.exit(2);
  }
  return pkg;
}

/** Synchronous sleep without a shell (`sleep` does not exist on Windows). */
function sleep(seconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.round(seconds * 1000));
}

/** Lines of logcat (main, system and crash buffers) that report a crash of `pid` or `pkg`. */
function crashLines(log, pid, pkg) {
  return log.split(/\r?\n/).filter((line) => {
    if (!CRASH_PATTERN.test(line) && !line.includes(`>>> ${pkg} <<<`)) return false;
    // threadtime format: "MM-DD hh:mm:ss.mmm  PID  TID L tag: message"
    const cols = line.trim().split(/\s+/);
    return line.includes(pkg) || (pid !== null && (cols[2] === pid || line.includes(`pid ${pid}`)));
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.apk)) {
    console.error(`APK not found: ${opts.apk}`);
    console.error('Build it first: npx expo prebuild --platform android, then cd android && ./gradlew assembleRelease');
    process.exit(2);
  }
  const sdk = findSdk();
  const env = sdkEnv(sdk);
  const { adb } = tools(sdk);
  const serial = runningEmulator({ adb }, env);
  if (!serial) {
    console.error('No running emulator found. Start one with `make emulator`.');
    process.exit(2);
  }
  const pkg = appPackage();

  const run = (args, { check = true } = {}) => {
    const r = spawnSync(adb, ['-s', serial, ...args], { env, encoding: 'utf8' });
    if (check && r.status !== 0) {
      console.error(`adb ${args.join(' ')} failed:\n${(r.stdout || '') + (r.stderr || '')}`);
      process.exit(1);
    }
    return (r.stdout || '').trim();
  };
  const pidOf = () => run(['shell', 'pidof', pkg], { check: false }).split(/\s+/)[0] || null;

  // `cmd package resolve-activity --brief` prints the component on its last line.
  const component = () => run(['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c',
    'android.intent.category.LAUNCHER', pkg]).split(/\r?\n/).pop().trim();

  console.log(`Release smoke check: ${path.relative(ROOT, opts.apk) || opts.apk} on ${serial}, package ${pkg}`);
  console.log(`${opts.launches} launches per round, ${opts.wait} s each\n`);

  const failures = [];
  let total = 0;
  const rounds = [
    { name: 'fresh', install: () => { run(['uninstall', pkg], { check: false }); run(['install', opts.apk]); } },
    { name: 'existing', install: () => run(['install', '-r', opts.apk]) },
  ];

  for (const round of rounds) {
    console.log(`Round "${round.name}": installing...`);
    round.install();
    const activity = component();
    for (let i = 1; i <= opts.launches; i++) {
      total++;
      run(['shell', 'am', 'force-stop', pkg]);
      run(['logcat', '-c']);
      run(['shell', 'am', 'start', '-W', '-n', activity]);
      const startPid = pidOf();
      sleep(opts.wait);
      const endPid = pidOf();
      const log = run(['logcat', '-d', '-v', 'threadtime', '-b', 'main,system,crash'], { check: false });
      const crashes = crashLines(log, startPid, pkg);

      const problems = [];
      if (!endPid) problems.push('process not alive');
      else if (startPid && endPid !== startPid) problems.push(`process restarted (pid ${startPid} -> ${endPid})`);
      if (crashes.length > 0) problems.push('crash in logcat');

      const label = `${round.name} #${i}${round.name === 'fresh' && i === 1 ? ' (no data)' : ''}`;
      if (problems.length === 0) {
        console.log(`  ok    ${label} (pid ${endPid})`);
      } else {
        console.log(`  FAIL  ${label}: ${problems.join(', ')}`);
        for (const line of crashes.slice(0, 4)) console.log(`        ${line.trim()}`);
        failures.push(label);
      }
    }
  }
  run(['shell', 'am', 'force-stop', pkg], { check: false });

  console.log(`\n${total - failures.length}/${total} launches passed.`);
  if (failures.length > 0) {
    console.log(`Failed: ${failures.join(', ')}`);
    process.exit(1);
  }
}

module.exports = { crashLines, parseArgs };

if (require.main === module) main();
