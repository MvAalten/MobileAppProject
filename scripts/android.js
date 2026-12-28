#!/usr/bin/env node
// Android emulator helper, used by `make avd`, `make emulator` and `make android`.
// Plain Node so it works the same on Linux, macOS and Windows.
//
//   node scripts/android.js avd       create the emulator (AVD) if it does not exist yet
//   node scripts/android.js emulator  start the emulator if it is not running, wait until booted
//   node scripts/android.js run       start the emulator, then build + install the dev build
//
// The SDK is found via ANDROID_HOME, ANDROID_SDK_ROOT, or the Android Studio default
// (~/Android/Sdk on Linux, ~/Library/Android/sdk on macOS, %LOCALAPPDATA%\Android\Sdk on Windows).
// Install the SDK packages first, see README "Android emulator".
'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AVD = process.env.AVD || 'fitness_api36';
const SYSTEM_IMAGE = 'system-images;android-36;default;x86_64';
const DEVICE = 'pixel_7';
const BOOT_TIMEOUT_S = 300;
const isWin = process.platform === 'win32';
const exe = (name) => (isWin ? `${name}.exe` : name);

function sdkCandidates(env = process.env, platform = process.platform, home = os.homedir()) {
  const list = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT];
  if (platform === 'win32' && env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Android', 'Sdk'));
  else if (platform === 'darwin') list.push(path.join(home, 'Library', 'Android', 'sdk'));
  else list.push(path.join(home, 'Android', 'Sdk'));
  return list.filter(Boolean);
}

function findSdk() {
  const sdk = sdkCandidates().find((p) => fs.existsSync(path.join(p, 'platform-tools')));
  if (!sdk) {
    console.error('Android SDK not found. Set ANDROID_HOME or see README "Android emulator".');
    process.exit(1);
  }
  return sdk;
}

function tools(sdk) {
  return {
    adb: path.join(sdk, 'platform-tools', exe('adb')),
    emulator: path.join(sdk, 'emulator', exe('emulator')),
    avdmanager: path.join(sdk, 'cmdline-tools', 'latest', 'bin', isWin ? 'avdmanager.bat' : 'avdmanager'),
  };
}

function sdkEnv(sdk) {
  const env = { ...process.env, ANDROID_HOME: sdk, EXPO_NO_TELEMETRY: '1' };
  env.PATH = [path.join(sdk, 'platform-tools'), path.join(sdk, 'emulator'), env.PATH].join(path.delimiter);
  return env;
}

function out(cmd, args, env) {
  const r = spawnSync(cmd, args, { env, encoding: 'utf8', shell: isWin && cmd.endsWith('.bat') });
  return (r.stdout || '').trim();
}

function avdExists(t, env) {
  return out(t.emulator, ['-list-avds'], env).split(/\r?\n/).includes(AVD);
}

function createAvd(t, env) {
  if (avdExists(t, env)) {
    console.log(`Emulator "${AVD}" already exists.`);
    return;
  }
  console.log(`Creating emulator "${AVD}" (${DEVICE}, ${SYSTEM_IMAGE})...`);
  const r = spawnSync(t.avdmanager, ['create', 'avd', '-n', AVD, '-k', SYSTEM_IMAGE, '-d', DEVICE], {
    env,
    input: 'no\n', // "Do you wish to create a custom hardware profile?"
    stdio: ['pipe', 'inherit', 'inherit'],
    shell: isWin,
  });
  if (r.status !== 0) process.exit(r.status || 1);
}

function runningEmulator(t, env) {
  const lines = out(t.adb, ['devices'], env).split(/\r?\n/);
  const line = lines.find((l) => /^emulator-\d+\s+device$/.test(l));
  return line ? line.split(/\s+/)[0] : null;
}

function booted(t, env, serial) {
  return out(t.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], env) === '1';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startEmulator(t, env) {
  let serial = runningEmulator(t, env);
  if (!serial) {
    if (!avdExists(t, env)) createAvd(t, env);
    console.log(`Starting emulator "${AVD}"...`);
    const child = spawn(t.emulator, ['-avd', AVD, '-no-boot-anim', '-no-metrics'], {
      env,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }
  for (let s = 0; s < BOOT_TIMEOUT_S; s += 2) {
    serial = serial || runningEmulator(t, env);
    if (serial && booted(t, env, serial)) {
      console.log(`Emulator ready: ${serial}`);
      return serial;
    }
    await sleep(2000);
  }
  console.error(`Emulator did not finish booting within ${BOOT_TIMEOUT_S} s.`);
  process.exit(1);
}

async function main(cmd) {
  const sdk = findSdk();
  const env = sdkEnv(sdk);
  const t = tools(sdk);
  if (cmd === 'avd') return createAvd(t, env);
  await startEmulator(t, env);
  if (cmd === 'emulator') return;
  if (cmd === 'run') {
    const r = spawnSync('npx', ['expo', 'run:android', '--device', AVD], { env, stdio: 'inherit', shell: isWin });
    process.exit(r.status ?? 1);
  }
  console.error('Usage: node scripts/android.js avd|emulator|run');
  process.exit(2);
}

module.exports = { sdkCandidates, findSdk, tools, sdkEnv, runningEmulator };

if (require.main === module) main(process.argv[2]);
