#!/usr/bin/env node
/**
 * Dependency guard: every production dependency (direct and transitive) must
 *   (a) have an open-source license from LICENSE_ALLOWLIST, and
 *   (b) not match a BANNED_PATTERNS entry (Google/Firebase, telemetry, network updates).
 *
 * The package list comes from package-lock.json, so it covers optional platform packages
 * too, even when they are not installed on this machine. Licenses come from the lockfile,
 * or from the installed package.json when the lockfile has none.
 *
 * Usage: node scripts/check-deps.js   (or: make deps / npm run check:deps)
 * Exit codes: 0 = all good, 1 = violations found, 2 = could not read the project files.
 *
 * Plain Node, no dependencies, works on Linux, macOS and Windows.
 * The logic is exported as pure functions so it can be unit-tested with node:test.
 */

const fs = require('node:fs');
const path = require('node:path');

/** SPDX ids of licenses we accept (compared case-insensitively). */
const LICENSE_ALLOWLIST = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'Python-2.0',
  'MPL-2.0',
];

/**
 * Single packages allowed with a license that is not on the allowlist.
 * The exception only applies when the package's license string matches exactly.
 */
const LICENSE_EXCEPTIONS = {
  'caniuse-lite': {
    license: 'CC-BY-4.0',
    reason: 'browser-support data table (not code), pulled in by the Babel/browserslist toolchain',
  },
};

/**
 * Banned package-name patterns. A pattern matches when its words appear as consecutive
 * words of the package name, where words are split on @ / . _ and -.
 * So "firebase" matches "@react-native-firebase/app" and "expo-updates" matches
 * "expo-updates", but "segment" does not match "segmented-control".
 * Note: "google" also bans @expo-google-fonts/* (fonts fetched from Google) on purpose.
 */
const BANNED_PATTERNS = [
  // Google / Firebase / Play Services / ads
  'google',
  'googleapis',
  'googlemaps',
  'google-analytics',
  'google-services',
  'google-mobile-ads',
  'gcp',
  'firebase',
  '@react-native-firebase',
  '@react-native-google-signin',
  'play-services',
  'gms',
  'admob',
  // Telemetry, analytics, crash reporting and push services
  'sentry',
  'bugsnag',
  'crashlytics',
  'analytics',
  'segment',
  'amplitude',
  'mixpanel',
  'posthog',
  'datadog',
  'newrelic',
  'appcenter',
  'applicationinsights',
  'logrocket',
  'rollbar',
  'onesignal',
  'gtag',
  'react-ga',
  'react-ga4',
  'expo-insights',
  'expo-tracking-transparency',
  // Over-the-air updates from a server
  'expo-updates',
  'code-push',
];

const ALLOWED = new Set(LICENSE_ALLOWLIST.map((id) => id.toLowerCase()));
const OPERATORS = ['(', ')', 'AND', 'OR', 'WITH'];

/** Split an SPDX expression into tokens: '(', ')', 'AND', 'OR', 'WITH' or a license id. */
function tokenize(expr) {
  return expr
    .replace(/\(/g, ' ( ')
    .replace(/\)/g, ' ) ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (/^(and|or|with)$/i.test(t) ? t.toUpperCase() : t));
}

/** True for a token that looks like an SPDX license exception (e.g. "LLVM-exception"). */
function isExceptionId(token) {
  return /exception/i.test(token) && !ALLOWED.has(token.toLowerCase());
}

/**
 * Parse an SPDX expression into a tree:
 *   { type: 'license', id, exception? } | { type: 'and' | 'or', left, right }
 * Throws on syntax errors. AND binds tighter than OR, as in the SPDX spec.
 */
function parseLicenseExpression(expr) {
  const tokens = tokenize(expr);
  let pos = 0;

  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseOr() {
    let left = parseAnd();
    while (peek() === 'OR') {
      next();
      left = { type: 'or', left, right: parseAnd() };
    }
    return left;
  }

  function parseAnd() {
    let left = parseAtom();
    while (peek() === 'AND') {
      next();
      left = { type: 'and', left, right: parseAtom() };
    }
    return left;
  }

  function parseAtom() {
    const token = next();
    if (token === undefined) throw new Error('unexpected end of expression');
    if (token === '(') {
      const inner = parseOr();
      if (next() !== ')') throw new Error('missing )');
      return inner;
    }
    if (OPERATORS.includes(token)) throw new Error(`unexpected "${token}"`);
    const node = { type: 'license', id: token };
    if (peek() === 'WITH') {
      next();
      const exception = next();
      if (exception === undefined || OPERATORS.includes(exception)) {
        throw new Error('missing exception after WITH');
      }
      if (!isExceptionId(exception)) {
        throw new Error(`"${exception}" is not a license exception`);
      }
      node.exception = exception;
    }
    return node;
  }

  if (tokens.length === 0) throw new Error('empty expression');
  const tree = parseOr();
  if (pos !== tokens.length) throw new Error(`unexpected "${tokens[pos]}"`);
  return tree;
}

/**
 * Whether a parsed tree is acceptable. "X+" ("or any later version") is never accepted:
 * later versions are unknown licenses. "X WITH exception" is judged on X, since an
 * exception only adds permissions.
 */
function evaluate(tree) {
  if (tree.type === 'license') return !tree.id.endsWith('+') && ALLOWED.has(tree.id.toLowerCase());
  if (tree.type === 'and') return evaluate(tree.left) && evaluate(tree.right);
  return evaluate(tree.left) || evaluate(tree.right);
}

/**
 * Check one license value from a lockfile or package.json.
 * Accepts an SPDX string, a legacy { type } object, or a legacy array of those
 * (an array is treated as AND: every listed license must be allowed).
 * Returns { ok: boolean, reason?: string }.
 */
function checkLicense(license) {
  if (Array.isArray(license)) {
    if (license.length === 0) return { ok: false, reason: 'missing license' };
    for (const item of license) {
      const result = checkLicense(item);
      if (!result.ok) return result;
    }
    return { ok: true };
  }
  if (license && typeof license === 'object') return checkLicense(license.type);
  if (typeof license !== 'string' || license.trim() === '') {
    return { ok: false, reason: 'missing license' };
  }

  const expr = license.trim();
  if (/^UNLICENSED$/i.test(expr)) return { ok: false, reason: 'UNLICENSED (proprietary)' };
  if (/^SEE LICEN[CS]E IN /i.test(expr)) {
    return { ok: false, reason: `custom license file ("${expr}")` };
  }

  let tree;
  try {
    tree = parseLicenseExpression(expr);
  } catch (error) {
    return { ok: false, reason: `unknown license "${expr}" (${error.message})` };
  }
  return evaluate(tree) ? { ok: true } : { ok: false, reason: `license not allowed: "${expr}"` };
}

function nameWords(name) {
  return String(name)
    .toLowerCase()
    .split(/[@/._-]+/)
    .filter(Boolean);
}

/** Returns the first BANNED_PATTERNS entry that matches the package name, or null. */
function isBanned(name) {
  const words = nameWords(name);
  for (const pattern of BANNED_PATTERNS) {
    const needle = nameWords(pattern);
    for (let i = 0; i + needle.length <= words.length; i++) {
      if (needle.every((word, j) => words[i + j] === word)) return pattern;
    }
  }
  return null;
}

/** Normalised license field of a parsed package.json (falls back to legacy `licenses`). */
function licenseOf(pkg) {
  if (!pkg) return undefined;
  if (pkg.license !== undefined && pkg.license !== null && pkg.license !== '') return pkg.license;
  if (pkg.licenses !== undefined) return pkg.licenses;
  return undefined;
}

/** Package name from a lockfile key: "node_modules/a/node_modules/@s/b" -> "@s/b". */
function nameFromLockPath(lockPath) {
  const marker = 'node_modules/';
  const index = lockPath.lastIndexOf(marker);
  return index === -1 ? lockPath : lockPath.slice(index + marker.length);
}

/** Target name of an "npm:" alias spec ("npm:@s/b@^1" -> "@s/b"), or null. */
function aliasTarget(spec) {
  if (typeof spec !== 'string' || !spec.startsWith('npm:')) return null;
  const rest = spec.slice(4);
  const at = rest.indexOf('@', 1);
  return at === -1 ? rest : rest.slice(0, at);
}

/**
 * Compare package.json `dependencies` with the lockfile root's `dependencies`.
 * Returns a list of human-readable differences (empty when they match).
 */
function checkRootDependencies(packageJson, lockfile) {
  const declared = (packageJson && packageJson.dependencies) || {};
  const root = lockfile && lockfile.packages && lockfile.packages[''];
  if (!root) return ['package-lock.json has no root entry (packages[""]); run "npm install"'];
  const locked = root.dependencies || {};
  const differences = [];
  for (const name of new Set([...Object.keys(declared), ...Object.keys(locked)])) {
    if (declared[name] !== locked[name]) {
      differences.push(
        `${name}: package.json has ${declared[name] ?? '(none)'}, ` +
          `package-lock.json has ${locked[name] ?? '(none)'}`
      );
    }
  }
  return differences;
}

/**
 * Production packages from a parsed package-lock.json (lockfile v2/v3 `packages` map).
 * Skips the root (""), `dev` entries and `link: true` entries. `devOptional` entries are
 * kept: they can ship through an optional production parent.
 * `readManifest(lockPath)` returns the installed package.json for that path, or null.
 * Returns [{ path, name, names, version, license, lockLicense, installed, optional }]:
 * `license` is the installed package.json license when installed, else the lockfile license;
 * `lockLicense` is always the lockfile license (may be undefined).
 */
function collectPackages(lockfile, readManifest = () => null) {
  const entries = (lockfile && lockfile.packages) || {};
  const rootDeps = (entries[''] && entries[''].dependencies) || {};
  const packages = [];

  for (const [lockPath, entry] of Object.entries(entries)) {
    if (lockPath === '' || entry.dev || entry.link) continue;

    const pathName = nameFromLockPath(lockPath);
    const manifest = readManifest(lockPath);
    const names = new Set([pathName]);
    if (entry.name) names.add(entry.name); // lockfile records alias targets here
    if (manifest && manifest.name) names.add(manifest.name);
    // Direct "npm:" aliases: "foo": "npm:bar@1" installs bar under node_modules/foo.
    if (lockPath === `node_modules/${pathName}`) {
      const target = aliasTarget(rootDeps[pathName]);
      if (target) names.add(target);
    }

    packages.push({
      path: lockPath,
      name: manifest ? manifest.name : entry.name || pathName,
      names: [...names],
      version: entry.version || (manifest && manifest.version),
      license: manifest !== null ? licenseOf(manifest) : entry.license,
      lockLicense: entry.license,
      installed: manifest !== null,
      optional: Boolean(entry.optional),
    });
  }
  return packages;
}

/**
 * Check a list of packages:
 *   [{ name, version, license, lockLicense?, path?, names?, installed?, optional? }].
 * `installed` defaults to true; `names` defaults to [name].
 * For an installed package that has a `lockLicense` key, both `license` (installed
 * package.json) and `lockLicense` (lockfile) must be present and allowed. They may differ
 * as text as long as both are allowed (e.g. "MIT" vs "(MIT)").
 * An optional package that is not installed here and has no license anywhere is still
 * ban-checked, but counted as unverified instead of failing.
 * Returns { checked, unverified: [{ name, version }], problems: [{ name, version, kind, message }] }.
 * kind is 'license' | 'banned' | 'manifest' | 'missing'.
 */
function checkPackages(packages) {
  const seen = new Set();
  const problems = [];
  const unverified = [];

  for (const pkg of packages) {
    const key = pkg.path || `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const label = pkg.name || (pkg.names && pkg.names[0]) || pkg.path;
    const report = (kind, message) => problems.push({ name: label, version: pkg.version, kind, message });
    const installed = pkg.installed !== false;

    if (installed && !pkg.name) report('manifest', 'installed package.json has no "name"');

    const names = new Set([...(pkg.names || []), pkg.name].filter(Boolean));
    for (const name of names) {
      const banned = isBanned(name);
      if (banned) report('banned', `banned package "${name}" (matches "${banned}")`);
    }

    const hasLicense = pkg.license !== undefined && pkg.license !== null && pkg.license !== '';
    if (!installed && !hasLicense) {
      if (pkg.optional) {
        unverified.push({ name: label, version: pkg.version });
      } else {
        report('missing', 'not installed and no license in package-lock.json; run "npm ci"');
      }
      continue;
    }

    const exception = LICENSE_EXCEPTIONS[pkg.name];
    const judge = (license, source) => {
      if (exception && license === exception.license) return;
      const result = checkLicense(license);
      if (!result.ok) report('license', `${source}: ${result.reason}`);
    };

    if (installed && 'lockLicense' in pkg) {
      judge(pkg.license, 'installed package.json');
      judge(pkg.lockLicense, 'package-lock.json');
    } else {
      judge(pkg.license, installed ? 'package.json' : 'package-lock.json');
    }
  }

  return { checked: seen.size, unverified, problems };
}

/** Human-readable report for checkPackages() output. */
function formatReport({ checked, unverified, problems }) {
  const lines = [
    `check-deps: ${checked} production packages checked, ${unverified.length} unverified, ` +
      `${problems.length} problem(s).`,
  ];
  if (unverified.length > 0) {
    lines.push('', 'Unverified (optional, not installed on this platform, no license in lockfile;');
    lines.push('names were still checked against the banned list):');
    for (const p of unverified) lines.push(`  ${p.name}@${p.version}`);
  }
  if (problems.length > 0) {
    lines.push('', 'Problems:');
    for (const p of problems) lines.push(`  [${p.kind}] ${p.name}@${p.version}: ${p.message}`);
    lines.push(
      '',
      'Allowed licenses: ' + LICENSE_ALLOWLIST.join(', ') + ' (an OR choice needs one allowed option).',
      'Remove the package, or if it is fine after review, update the lists in scripts/check-deps.js.'
    );
  }
  return lines.join('\n');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main() {
  const projectRoot = path.resolve(__dirname, '..');
  const lockFile = path.join(projectRoot, 'package-lock.json');
  let packageJson;
  let lockfile;
  try {
    packageJson = readJson(path.join(projectRoot, 'package.json'));
    if (!fs.existsSync(lockFile)) throw new Error('package-lock.json is missing; run "npm install"');
    lockfile = readJson(lockFile);
  } catch (error) {
    console.error(`check-deps: ${error.message}`);
    return 2;
  }

  const differences = checkRootDependencies(packageJson, lockfile);
  if (differences.length > 0) {
    console.error('check-deps: package.json and package-lock.json disagree; run "npm install":');
    for (const line of differences) console.error(`  ${line}`);
    return 1;
  }

  const readManifest = (lockPath) => {
    const file = path.join(projectRoot, ...lockPath.split('/'), 'package.json');
    if (!fs.existsSync(file)) return null;
    try {
      return readJson(file);
    } catch {
      return {}; // unreadable manifest: treated as installed without a name
    }
  };

  const report = checkPackages(collectPackages(lockfile, readManifest));
  const text = formatReport(report);
  if (report.problems.length > 0) {
    console.error(text);
    return 1;
  }
  console.log(text);
  return 0;
}

module.exports = {
  LICENSE_ALLOWLIST,
  LICENSE_EXCEPTIONS,
  BANNED_PATTERNS,
  parseLicenseExpression,
  isExceptionId,
  checkLicense,
  isBanned,
  licenseOf,
  nameFromLockPath,
  aliasTarget,
  checkRootDependencies,
  collectPackages,
  checkPackages,
  formatReport,
};

if (require.main === module) {
  process.exitCode = main();
}
