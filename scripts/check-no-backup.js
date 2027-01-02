#!/usr/bin/env node
/**
 * Guard: nothing of the app may go to cloud backup or device transfer (part of `make check`).
 *
 * Needs no Android SDK and does not run `expo prebuild`. It checks that
 *   1. app.json is the app config (no app.config.* next to it), registers
 *      plugins/with-no-backup.js, sets android.allowBackup to false, and gives
 *      expo-secure-store configureAndroidBackup: false (its default is true);
 *   2. the plugin chain from app.json (with-no-backup and expo-secure-store with its
 *      app.json options, in app.json order) turns a template manifest that has
 *      allowBackup="true" and expo-secure-store's rules into allowBackup="false",
 *      fullBackupContent="@xml/no_backup_rules" and
 *      dataExtractionRules="@xml/no_data_extraction_rules";
 *   3. the plugin's dangerous mod, run against a temp android/ folder, writes both rule
 *      files under app/src/main/res/xml only: well-formed, no <include>, and an
 *      <exclude domain="…" path="."> for every domain in EXPECTED_DOMAINS, in
 *      <full-backup-content> and in both <cloud-backup> and <device-transfer>; a second
 *      run changes nothing.
 *
 * EXPECTED_DOMAINS is hard-coded on purpose: shrinking the plugin's list must fail this
 * guard. It does not prove the merged APK manifest; `aapt dump xmltree` on a built APK
 * does (see README).
 *
 * Exit 0 = ok, 1 = check failed.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { xmlStructureProblem, DYNAMIC_CONFIGS } = require('./check-release-manifest.js');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_REF = './plugins/with-no-backup.js';
const SECURE_STORE = 'expo-secure-store';

const EXPECTED_DOMAINS = [
  'root',
  'file',
  'database',
  'sharedpref',
  'external',
  'device_root',
  'device_file',
  'device_database',
  'device_sharedpref',
];

const EXPECTED_MANIFEST = {
  'android:allowBackup': 'false',
  'android:fullBackupContent': '@xml/no_backup_rules',
  'android:dataExtractionRules': '@xml/no_data_extraction_rules',
};

const RES_XML = path.join('app', 'src', 'main', 'res', 'xml');
const BACKUP_RULES_FILE = path.join(RES_XML, 'no_backup_rules.xml');
const EXTRACTION_RULES_FILE = path.join(RES_XML, 'no_data_extraction_rules.xml');

const pluginName = (p) => (Array.isArray(p) ? p[0] : p);
const pluginsOf = (appJson) => (appJson.expo && appJson.expo.plugins) || [];

function pluginRegistered(appJson) {
  return pluginsOf(appJson).some((p) => pluginName(p) === PLUGIN_REF);
}

/** Problems with app.json itself (registration and options). */
function appJsonProblems(appJson) {
  const problems = [];
  if (!pluginRegistered(appJson)) problems.push(`app.json expo.plugins does not include "${PLUGIN_REF}"`);
  const android = (appJson.expo && appJson.expo.android) || {};
  if (android.allowBackup !== false) {
    problems.push('app.json expo.android.allowBackup must be false');
  }
  for (const p of pluginsOf(appJson)) {
    if (pluginName(p) !== SECURE_STORE) continue;
    const opts = (Array.isArray(p) && p[1]) || {};
    if (opts.configureAndroidBackup !== false) {
      problems.push(
        `app.json ${SECURE_STORE} must set configureAndroidBackup: false (its default true writes its own backup rules)`
      );
    }
  }
  return problems;
}

/** A manifest object as the Expo template + expo-secure-store would leave it. */
function templateManifest() {
  return {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android', package: 'check' },
      application: [
        {
          $: {
            'android:name': '.MainApplication',
            'android:allowBackup': 'true',
            'android:fullBackupContent': '@xml/secure_store_backup_rules',
            'android:dataExtractionRules': '@xml/secure_store_data_extraction_rules',
          },
        },
      ],
    },
  };
}

/**
 * Apply the backup-related plugins from app.json, in app.json order, and run the
 * resulting android manifest mod on `manifest`. `resolve` maps a plugin name to its module.
 * Returns the <application> attributes.
 */
async function runManifestChain(appJson, manifest, resolve) {
  let config = { name: 'check', slug: 'check', android: { ...(appJson.expo && appJson.expo.android) } };
  for (const p of pluginsOf(appJson)) {
    const name = pluginName(p);
    if (name !== PLUGIN_REF && name !== SECURE_STORE) continue;
    const mod = resolve(name);
    config = (mod.default || mod)(config, Array.isArray(p) ? p[1] : undefined);
  }
  const manifestMod = config.mods && config.mods.android && config.mods.android.manifest;
  if (typeof manifestMod !== 'function') throw new Error('no android manifest mod was registered');
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...a) => warnings.push(a.join(' '));
  let result;
  try {
    result = await manifestMod({
      ...config,
      modResults: manifest,
      modRequest: { platform: 'android', modName: 'manifest', introspect: false },
    });
  } finally {
    console.warn = origWarn;
  }
  return { attrs: result.modResults.manifest.application[0].$, warnings };
}

function manifestAttrProblems(attrs) {
  const problems = [];
  for (const [k, v] of Object.entries(EXPECTED_MANIFEST)) {
    if (attrs[k] !== v) problems.push(`${k} is ${JSON.stringify(attrs[k])}, expected "${v}"`);
  }
  return problems;
}

/** Domains excluded with path="." in `xml` (the whole string). */
function excludedDomains(xml) {
  const out = new Set();
  for (const [el] of xml.matchAll(/<exclude\b[^>]*>/g)) {
    const domain = (el.match(/\bdomain="([^"]*)"/) || [])[1];
    const p = (el.match(/\bpath="([^"]*)"/) || [])[1];
    if (domain && p === '.') out.add(domain);
  }
  return out;
}

const stripComments = (xml) => xml.replace(/<!--[\s\S]*?-->/g, '');

function missingDomains(xml) {
  const got = excludedDomains(xml);
  return EXPECTED_DOMAINS.filter((d) => !got.has(d));
}

function fullBackupContentProblems(xml) {
  const problems = [];
  const structure = xmlStructureProblem(xml, 'full-backup-content');
  if (structure) problems.push(`not well-formed XML: ${structure}`);
  const body = stripComments(xml);
  if (/<include\b/.test(body)) problems.push('has an <include>');
  for (const d of missingDomains(body)) problems.push(`domain ${d} is not excluded`);
  return problems;
}

function dataExtractionRulesProblems(xml) {
  const problems = [];
  const structure = xmlStructureProblem(xml, 'data-extraction-rules');
  if (structure) problems.push(`not well-formed XML: ${structure}`);
  const body = stripComments(xml);
  if (/<include\b/.test(body)) problems.push('has an <include>');
  for (const section of ['cloud-backup', 'device-transfer']) {
    const blocks = [...body.matchAll(new RegExp(`<${section}\\b[^>]*?(/>|>([\\s\\S]*?)</${section}>)`, 'g'))];
    if (blocks.length !== 1) {
      problems.push(`expected 1 <${section}>, found ${blocks.length}`);
      continue;
    }
    for (const d of missingDomains(blocks[0][2] || '')) problems.push(`${section}: domain ${d} is not excluded`);
  }
  return problems;
}

/** Every file under `dir`, relative to it. */
function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
  });
}

async function runDangerousMod(plugin, androidRoot) {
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
 * opts.root: project root (default: this repo); opts.pluginPath: plugin module to run (tests).
 * The plugin and expo-secure-store always come from this repo unless pluginPath is given.
 */
async function main({ root = ROOT, pluginPath } = {}) {
  const errors = [];

  for (const f of DYNAMIC_CONFIGS) {
    if (fs.existsSync(path.join(root, f))) {
      errors.push(`${f} exists, so app.json is not the real config; register the plugin there and update this guard`);
    }
  }
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  errors.push(...appJsonProblems(appJson));

  const pluginFile = pluginPath || path.join(ROOT, PLUGIN_REF);
  const resolve = (name) =>
    name === PLUGIN_REF ? require(pluginFile) : require(require.resolve(`${name}/app.plugin.js`, { paths: [ROOT] }));

  if (pluginRegistered(appJson)) {
    const { attrs } = await runManifestChain(appJson, templateManifest(), resolve);
    for (const p of manifestAttrProblems(attrs)) errors.push(`manifest after app.json plugins: ${p}`);
  }

  const plugin = require(pluginFile);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'no-backup-'));
  try {
    const androidRoot = path.join(tmp, 'android');
    await runDangerousMod(plugin, androidRoot);
    const checks = [
      [BACKUP_RULES_FILE, fullBackupContentProblems],
      [EXTRACTION_RULES_FILE, dataExtractionRulesProblems],
    ];
    const before = {};
    for (const [rel, check] of checks) {
      const file = path.join(androidRoot, rel);
      const label = rel.split(path.sep).join('/');
      if (!fs.existsSync(file)) {
        errors.push(`plugin did not write android/${label}`);
        continue;
      }
      const xml = fs.readFileSync(file, 'utf8');
      before[rel] = xml;
      for (const p of check(xml)) errors.push(`${path.basename(rel)}: ${p}`);
    }
    const extra = listFiles(androidRoot).filter((f) => f !== BACKUP_RULES_FILE && f !== EXTRACTION_RULES_FILE);
    if (extra.length) errors.push(`plugin wrote files other than the two rule files: ${extra.join(', ')}`);
    // Second run must be a no-op (idempotent prebuild).
    if (Object.keys(before).length === checks.length) {
      await runDangerousMod(plugin, androidRoot);
      for (const [rel] of checks) {
        if (fs.readFileSync(path.join(androidRoot, rel), 'utf8') !== before[rel]) {
          errors.push(`plugin is not idempotent: second run changed ${path.basename(rel)}`);
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  if (errors.length) {
    for (const e of errors) console.error(`FAIL ${e}`);
    return 1;
  }
  console.log(
    `OK no backup: allowBackup=false, ${EXPECTED_DOMAINS.length} domains excluded for cloud-backup and device-transfer`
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
  appJsonProblems,
  templateManifest,
  runManifestChain,
  manifestAttrProblems,
  fullBackupContentProblems,
  dataExtractionRulesProblems,
  excludedDomains,
  PLUGIN_REF,
  EXPECTED_DOMAINS,
  EXPECTED_MANIFEST,
  BACKUP_RULES_FILE,
  EXTRACTION_RULES_FILE,
};
