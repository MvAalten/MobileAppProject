#!/usr/bin/env node
/**
 * Guard: release builds must not get network permissions (part of `make check`).
 *
 * Needs no Android SDK and does not run `expo prebuild`, so it is fast and works
 * on Linux and Windows CI. It checks that
 *   1. app.json is the app config (no app.config.* next to it) and registers
 *      plugins/with-no-internet-release.js, and
 *   2. the plugin's Android mod, run against a temp android/ folder, writes
 *      android/app/src/release/AndroidManifest.xml: well-formed, the tools
 *      namespace declared, every <uses-permission> a tools:node="remove", and
 *      every permission in EXPECTED_REMOVED present.
 *
 * EXPECTED_REMOVED is hard-coded on purpose: shrinking the plugin's list must
 * fail this guard. It does not prove the merged APK manifest; `aapt dump
 * permissions` on a release APK does (see README).
 *
 * Exit 0 = ok, 1 = check failed.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_REF = './plugins/with-no-internet-release.js';

const EXPECTED_REMOVED = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.ACCESS_LOCAL_NETWORK',
  'android.permission.CHANGE_NETWORK_STATE',
  'android.permission.CHANGE_WIFI_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
  'android.permission.NEARBY_WIFI_DEVICES',
];

/** Dynamic configs that would replace app.json as the real config. */
const DYNAMIC_CONFIGS = [
  'app.config.js',
  'app.config.ts',
  'app.config.mjs',
  'app.config.cjs',
  'app.config.json',
];

function pluginRegistered(appJson) {
  const plugins = (appJson.expo && appJson.expo.plugins) || [];
  return plugins.some((p) => (Array.isArray(p) ? p[0] : p) === PLUGIN_REF);
}

async function runPluginMod(plugin, androidRoot) {
  const config = plugin({ name: 'check', slug: 'check' });
  const mod = config.mods && config.mods.android && config.mods.android.dangerous;
  if (typeof mod !== 'function') throw new Error('plugin did not register an android dangerous mod');
  await mod({
    ...config,
    modRequest: {
      projectRoot: path.dirname(androidRoot),
      platformProjectRoot: androidRoot,
      platform: 'android',
      modName: 'dangerous',
      introspect: false,
    },
  });
}

/**
 * Minimal well-formedness check: one root element named `rootName` and balanced tags.
 * Returns an error string or null. Enough for small generated files like this one
 * (scripts/check-no-backup.js uses it for the backup rule files).
 */
function xmlStructureProblem(xml, rootName = 'manifest') {
  const body = xml
    // \uFEFF is a byte order mark; written as an escape so it stays visible.
    .replace(/^\uFEFF?\s*<\?xml[^?]*\?>/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const stack = [];
  let roots = 0;
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  let pos = 0;
  let m;
  while ((m = tag.exec(body))) {
    if (body.slice(pos, m.index).trim() !== '' && stack.length === 0) return 'text outside the root element';
    if (/[<>]/.test(body.slice(pos, m.index))) return 'malformed tag';
    pos = tag.lastIndex;
    const [, close, name, , selfClose] = m;
    if (close) {
      if (stack.pop() !== name) return `unbalanced </${name}>`;
    } else {
      if (stack.length === 0) roots += 1;
      if (!selfClose) stack.push(name);
    }
  }
  if (body.slice(pos).trim() !== '') return 'malformed or trailing content';
  if (stack.length) return `unclosed <${stack[stack.length - 1]}>`;
  if (roots !== 1) return `expected 1 root element, found ${roots}`;
  if (!new RegExp(`^<${rootName}[\\s/>]`).test(body)) return `root element is not <${rootName}>`;
  return null;
}

function manifestProblems(xml) {
  const problems = [];
  const structure = xmlStructureProblem(xml);
  if (structure) problems.push(`not well-formed XML: ${structure}`);
  if (!xml.includes('xmlns:tools="http://schemas.android.com/tools"')) {
    problems.push('tools namespace is not declared');
  }
  const removed = new Set();
  for (const [el] of xml.matchAll(/<uses-permission\b[^>]*>/g)) {
    const name = (el.match(/android:name="([^"]*)"/) || [])[1] || '(no name)';
    if (!/\btools:node="remove"/.test(el)) problems.push(`${name} is not tools:node="remove"`);
    else removed.add(name);
  }
  for (const name of EXPECTED_REMOVED) {
    if (!removed.has(name)) problems.push(`${name} is not removed`);
  }
  return problems;
}

/** opts.root: project root (default: this repo); opts.pluginPath: plugin module to run (tests). */
async function main({ root = ROOT, pluginPath } = {}) {
  const errors = [];

  for (const f of DYNAMIC_CONFIGS) {
    if (fs.existsSync(path.join(root, f))) {
      errors.push(`${f} exists, so app.json is not the real config; register the plugin there and update this guard`);
    }
  }
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  if (!pluginRegistered(appJson)) {
    errors.push(`app.json expo.plugins does not include "${PLUGIN_REF}"`);
  }

  // The plugin always comes from this repo unless pluginPath is given, even when `root`
  // points elsewhere: tests use a temp root for app.json/app.config.* but the real plugin.
  const plugin = require(pluginPath || path.join(ROOT, PLUGIN_REF));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-manifest-'));
  try {
    const androidRoot = path.join(tmp, 'android');
    await runPluginMod(plugin, androidRoot);
    const file = path.join(tmp, 'android', 'app', 'src', 'release', 'AndroidManifest.xml');
    if (!fs.existsSync(file)) {
      errors.push('plugin did not write android/app/src/release/AndroidManifest.xml');
    } else {
      const xml = fs.readFileSync(file, 'utf8');
      for (const p of manifestProblems(xml)) errors.push(`release manifest: ${p}`);
      // Second run must be a no-op (idempotent prebuild).
      if (plugin.writeReleaseManifest(androidRoot).changed) {
        errors.push('plugin is not idempotent: second run changed the release manifest');
      }
    }
    const debugDir = path.join(androidRoot, 'app', 'src', 'debug');
    const mainDir = path.join(androidRoot, 'app', 'src', 'main');
    if (fs.existsSync(debugDir) || fs.existsSync(mainDir)) {
      errors.push('plugin wrote outside src/release (debug builds must keep INTERNET)');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  if (errors.length) {
    for (const e of errors) console.error(`FAIL ${e}`);
    return 1;
  }
  console.log(
    `OK release manifest removes ${EXPECTED_REMOVED.length} network permissions (debug keeps INTERNET)`
  );
  return 0;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`FAIL ${err && err.stack ? err.stack : err}`);
      process.exit(1);
    }
  );
}

module.exports = {
  main,
  pluginRegistered,
  manifestProblems,
  xmlStructureProblem,
  PLUGIN_REF,
  EXPECTED_REMOVED,
  DYNAMIC_CONFIGS,
};
