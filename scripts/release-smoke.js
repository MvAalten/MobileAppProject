#!/usr/bin/env node
// Release smoke check, used by `make release-smoke`. Not part of `make check`: it needs a
// running Android emulator, which CI does not have.
//
//   node scripts/release-smoke.js [--apk <path>] [--launches <n>] [--wait <seconds>] [--keep-data]
//
// Installs the release APK (default android/app/build/outputs/apk/release/app-release.apk)
// on the running emulator and launches the app <n> times (default 10) in each of two rounds:
//
//   fresh     uninstall first, so launch 1 starts with no data (generates the database key)
//             and every later launch reads the existing key and database.
//             WARNING: this deletes ALL app data (database, key) on the emulator.
//             --keep-data skips this round.
//   existing  `adb install -r` over the data that is there, so every launch reads existing data
//
// Before each launch the app is force-stopped and logcat is cleared. A launch fails if:
//   - no process for the app shows up within about 2 s of `am start -W`;
//   - the process is not alive <wait> seconds (default 6) later, or its pid changed (it died
//     and was restarted);
//   - the resumed/focused activity (dumpsys activity) is not one of the app's;
//   - logcat shows a fatal crash (FATAL EXCEPTION, Fatal signal, SIGABRT, an uncaught C++
//     exception) for the app's pid or package.
// Limits: a launch that is stuck on the splash screen or in an ANR dialog that has not been
// shown yet still counts as alive and in the foreground. Exit code 1 if any launch failed,
// 2 if a prerequisite (APK, SDK, adb, emulator, app.json) is missing or the arguments are wrong.
// Plain Node so it works the same on Linux, macOS and Windows.
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_APK = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const CRASH_PATTERN = /FATAL EXCEPTION|Fatal signal|SIGABRT|terminating due to uncaught exception|Abort message/;
const USAGE = 'Usage: node scripts/release-smoke.js [--apk <path>] [--launches <n>] [--wait <seconds>] [--keep-data]';
const START_TIMEOUT_S = 2;

/** Parse the arguments. Returns the options, or `{ error }` with a message. Never exits. */
function parseArgs(argv) {
  const opts = { apk: DEFAULT_APK, launches: 10, wait: 6, keepData: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--keep-data') {
      opts.keepData = true;
      continue;
    }
    if (arg !== '--apk' && arg !== '--launches' && arg !== '--wait') {
      return { error: `Unknown argument: ${arg}\n${USAGE}` };
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value.\n${USAGE}` };
    i++;
    if (arg === '--apk') opts.apk = path.resolve(value);
    else if (arg === '--launches') opts.launches = Number(value);
    else opts.wait = Number(value);
  }
  if (!Number.isInteger(opts.launches) || opts.launches < 1) {
    return { error: '--launches must be a whole number of at least 1.' };
  }
  if (!Number.isFinite(opts.wait) || opts.wait <= 0) {
    return { error: '--wait must be a positive number of seconds.' };
  }
  return opts;
}

/** Lines of logcat (threadtime format) that report a crash of process `pid` or package `pkg`. */
function crashLines(log, pid, pkg) {
  const pidWord = pid === null || pid === undefined ? null : new RegExp(`\\bpid:? ${pid}\\b`);
  return log.split(/\r?\n/).filter((line) => {
    if (!CRASH_PATTERN.test(line) && !line.includes(`>>> ${pkg} <<<`)) return false;
    if (line.includes(pkg)) return true;
    if (pidWord === null) return false;
    // threadtime: "MM-DD hh:mm:ss.mmm  PID  TID L tag: message"; libc: "... pid 3444 (name)"
    const cols = line.trim().split(/\s+/);
    return cols[2] === String(pid) || pidWord.test(line);
  });
}

/** True if a `dumpsys activity activities` dump shows one of `pkg`'s activities resumed or focused. */
function inForeground(dump, pkg) {
  return dump
    .split(/\r?\n/)
    .some((line) => /mResumedActivity|topResumedActivity|ResumedActivity:|mFocusedApp|mFocusedWindow/.test(line)
      && line.includes(`${pkg}/`));
}

function appPackage() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  return (app.expo && app.expo.android && app.expo.android.package) || null;
}

/** Synchronous sleep without a shell (`sleep` does not exist on Windows). */
function sleep(seconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.round(seconds * 1000));
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) fail(opts.error);
  if (!fs.existsSync(opts.apk)) {
    fail(`APK not found: ${opts.apk}\n`
      + 'Build it first: npx expo prebuild --platform android, then cd android && ./gradlew assembleRelease');
  }
  const pkg = appPackage();
  if (!pkg) fail('app.json has no expo.android.package.');

  const { sdkCandidates, tools, sdkEnv, runningEmulator } = require('./android');
  const sdk = sdkCandidates().find((p) => fs.existsSync(path.join(p, 'platform-tools')));
  if (!sdk) fail('Android SDK not found. Set ANDROID_HOME or see README "Android emulator".');
  const env = sdkEnv(sdk);
  const { adb } = tools(sdk);
  if (!fs.existsSync(adb)) fail(`adb not found at ${adb}. Install platform-tools, see README "Android emulator".`);
  const serial = runningEmulator({ adb }, env);
  if (!serial) fail('No running emulator found. Start one with `make emulator`.');

  const run = (args, { check = true } = {}) => {
    const r = spawnSync(adb, ['-s', serial, ...args], { env, encoding: 'utf8' });
    if (r.error) {
      console.error(`adb ${args.join(' ')} could not run: ${r.error.message}`);
      process.exit(1);
    }
    if (check && r.status !== 0) {
      console.error(`adb ${args.join(' ')} failed:\n${(r.stdout || '') + (r.stderr || '')}`);
      process.exit(1);
    }
    return (r.stdout || '').trim();
  };
  const pidOf = () => run(['shell', 'pidof', pkg], { check: false }).split(/\s+/)[0] || null;
  const waitForPid = () => {
    for (let t = 0; t < START_TIMEOUT_S * 4; t++) {
      const pid = pidOf();
      if (pid) return pid;
      sleep(0.25);
    }
    return null;
  };
  // `cmd package resolve-activity --brief` prints the component on its last line.
  const component = () => run(['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c',
    'android.intent.category.LAUNCHER', pkg]).split(/\r?\n/).pop().trim();

  console.log(`Release smoke check: ${path.relative(ROOT, opts.apk) || opts.apk} on ${serial}, package ${pkg}`);
  console.log(`${opts.launches} launches per round, ${opts.wait} s each\n`);

  const failures = [];
  let total = 0;
  const rounds = [];
  if (!opts.keepData) {
    rounds.push({
      name: 'fresh',
      install: () => {
        console.log(`WARNING: uninstalling ${pkg} on ${serial}: ALL app data (database, key) will be deleted`);
        run(['uninstall', pkg], { check: false });
        run(['install', opts.apk]);
      },
    });
  }
  rounds.push({ name: 'existing', install: () => run(['install', '-r', opts.apk]) });

  for (const round of rounds) {
    console.log(`Round "${round.name}": installing...`);
    round.install();
    const activity = component();
    for (let i = 1; i <= opts.launches; i++) {
      total++;
      run(['shell', 'am', 'force-stop', pkg]);
      run(['logcat', '-c']);
      run(['shell', 'am', 'start', '-W', '-n', activity]);
      const startPid = waitForPid();
      const problems = [];
      let crashes = [];
      if (!startPid) {
        problems.push('process not found after start');
      } else {
        sleep(opts.wait);
        const endPid = pidOf();
        if (!endPid) problems.push('process not alive');
        else if (endPid !== startPid) problems.push(`process restarted (pid ${startPid} -> ${endPid})`);
        else if (!inForeground(run(['shell', 'dumpsys', 'activity', 'activities'], { check: false }), pkg)) {
          problems.push('app not in the foreground');
        }
      }
      const log = run(['logcat', '-d', '-v', 'threadtime', '-b', 'main,system,crash'], { check: false });
      crashes = crashLines(log, startPid, pkg);
      if (crashes.length > 0) problems.push('crash in logcat');

      const label = `${round.name} #${i}${round.name === 'fresh' && i === 1 ? ' (no data)' : ''}`;
      if (problems.length === 0) {
        console.log(`  ok    ${label} (pid ${startPid})`);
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

module.exports = { crashLines, inForeground, parseArgs, DEFAULT_APK };

if (require.main === module) main();
