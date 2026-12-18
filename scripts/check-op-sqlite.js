#!/usr/bin/env node
/**
 * Guard: op-sqlite must be built with SQLCipher and nothing else (part of `make check`).
 *
 * op-sqlite's Gradle file and podspec read the "op-sqlite" block in package.json.
 * Without it the app silently builds plain, unencrypted SQLite. Other keys switch on
 * backends or extensions that ship prebuilt, network-capable binaries (libsql, turso)
 * or extra native code. So this guard fails unless
 *   1. package.json "op-sqlite" is exactly { "sqlcipher": true },
 *   2. the @op-engineering/op-sqlite dependency is an exact version (no range), and
 *   3. package-lock.json has that same version, both as the root dependency
 *      (packages[""].dependencies) and as the installed package
 *      (packages["node_modules/@op-engineering/op-sqlite"].version).
 *
 * Not covered: op-sqlite's build.gradle also reads OPSQLite_* Gradle properties and
 * rootProject.ext. Those only set SDK/version values, not backends or crypto, and live in the
 * generated (gitignored) android/ folder, so this guard does not look at them.
 *
 * Exit 0 = ok, 1 = check failed, 2 = could not read the project files.
 * Plain Node, no dependencies.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PACKAGE = '@op-engineering/op-sqlite';
const EXPECTED_CONFIG = { sqlcipher: true };
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * Return a list of problems (empty when all is well).
 * @param {object} pkg parsed package.json
 * @param {object} lock parsed package-lock.json
 */
function opSqliteProblems(pkg, lock) {
  const problems = [];

  const config = pkg && pkg['op-sqlite'];
  if (config === undefined) {
    problems.push('package.json has no "op-sqlite" block: op-sqlite would build plain, unencrypted SQLite.');
  } else if (
    config === null ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    Object.keys(config).length !== 1 ||
    config.sqlcipher !== true
  ) {
    problems.push(
      `package.json "op-sqlite" must be exactly ${JSON.stringify(EXPECTED_CONFIG)}, found ${JSON.stringify(config)}.`,
    );
  }

  const version = pkg && pkg.dependencies && pkg.dependencies[PACKAGE];
  if (typeof version !== 'string') {
    problems.push(`package.json dependencies has no ${PACKAGE}.`);
    return problems;
  }
  if (!EXACT_VERSION.test(version)) {
    problems.push(`${PACKAGE} must be pinned to an exact version in package.json, found "${version}".`);
  }

  const packages = (lock && lock.packages) || {};
  const rootDeps = (packages[''] && packages[''].dependencies) || {};
  if (rootDeps[PACKAGE] !== version) {
    problems.push(
      `package-lock.json root dependency ${PACKAGE} is "${rootDeps[PACKAGE]}", package.json says "${version}". Run npm install.`,
    );
  }
  const installed = packages[`node_modules/${PACKAGE}`];
  const lockedVersion = installed && installed.version;
  if (lockedVersion !== version) {
    problems.push(
      `package-lock.json locks ${PACKAGE} at "${lockedVersion}", package.json says "${version}". Run npm install.`,
    );
  }

  return problems;
}

function main({ root = ROOT } = {}) {
  let pkg;
  let lock;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  } catch (err) {
    console.error(`check-op-sqlite: could not read package.json / package-lock.json: ${err.message}`);
    return 2;
  }

  const problems = opSqliteProblems(pkg, lock);
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length > 0) return 1;

  console.log(`OK op-sqlite ${pkg.dependencies[PACKAGE]} pinned, built with SQLCipher only`);
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { main, opSqliteProblems, PACKAGE, EXPECTED_CONFIG };
