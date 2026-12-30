#!/usr/bin/env node
/**
 * Decrypt and check an encrypted backup (`.fbak`) on a computer, without the app.
 *
 * A second, independent reader of docs/backup-format.md: it shares no code with the app's
 * `src/backup/format.ts`. It uses Node's own Argon2id (`crypto.argon2Sync`, OpenSSL), so a
 * backup made on a phone (vendored Argon2 C code) is checked against another implementation.
 *
 * Checks, in order: magic, format version, header length, header checksum, field values and
 * KDF bounds, file length, Argon2id key check (wrong passphrase), AES-256-GCM tag over header
 * and ciphertext, then the payload: the SQLCipher 4 database inside is decrypted page by page
 * in memory (each page's HMAC-SHA512 is verified), loaded into an in-memory SQLite with
 * `node:sqlite` and run through `PRAGMA integrity_check`. Nothing decrypted is written to disk.
 *
 * Usage:
 *   BACKUP_PASSPHRASE='…' node scripts/inspect-backup.js path/to/file.fbak
 *   node scripts/inspect-backup.js --passphrase-stdin path/to/file.fbak < passphrase.txt
 *   add --json for machine-readable output.
 * The passphrase is never taken from the command line (other users could see it in `ps`).
 *
 * Exit codes: 0 = valid backup, 1 = invalid backup or wrong passphrase, 2 = usage error.
 * Needs Node 24.7+ (crypto.argon2Sync) and works on Linux, macOS and Windows.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');

const MAGIC = Buffer.from([0x89, 0x46, 0x49, 0x54, 0x42, 0x41, 0x4b, 0x0a]);
const FORMAT_VERSION = 1;
const FIXED_BODY = 92; // header bytes before the app version
const CHECKSUM = 32;
const MIN_HEADER = FIXED_BODY + 1 + CHECKSUM;
const MAX_HEADER = FIXED_BODY + 64 + CHECKSUM;
const KDF_BOUNDS = {
  memoryKiB: [19 * 1024, 256 * 1024],
  iterations: [1, 10],
  parallelism: [1, 4],
};

// SQLCipher 4 defaults (the app does not change them): 4096-byte pages, AES-256-CBC with a
// per-page IV, HMAC-SHA512 over ciphertext + IV + page number (little endian), 16-byte salt at
// the start of page 1. With a raw key the key is used as is; the HMAC key is PBKDF2-HMAC-SHA512
// of the key with the salt XOR 0x3a and 2 iterations.
const PAGE = 4096;
const IV = 16;
const HMAC = 64;
const RESERVE = IV + HMAC;
const SALT = 16;
const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'latin1');

class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new BackupError(code, message);
}

function readU64(buf, offset) {
  const high = buf.readUInt32BE(offset);
  if (high >= 2 ** 21) return Infinity;
  return high * 2 ** 32 + buf.readUInt32BE(offset + 4);
}

/** Every check that needs no passphrase. Returns the header fields and the two parts. */
function parseBackup(file) {
  if (file.length < MAGIC.length || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    fail('bad-magic', 'not a backup file (bad magic bytes)');
  }
  if (file.length < 12) fail('truncated', 'file ends inside the header');
  const formatVersion = file.readUInt16BE(8);
  if (formatVersion !== FORMAT_VERSION) {
    fail('unsupported-version', `unknown format version ${formatVersion} (this reader knows ${FORMAT_VERSION})`);
  }
  const headerLength = file.readUInt16BE(10);
  if (headerLength < MIN_HEADER || headerLength > MAX_HEADER) {
    fail('corrupt-header', `header length ${headerLength} is outside ${MIN_HEADER}-${MAX_HEADER}`);
  }
  if (file.length < headerLength) fail('truncated', 'file ends inside the header');
  const header = file.subarray(0, headerLength);
  const body = header.subarray(0, headerLength - CHECKSUM);
  const checksum = crypto.createHash('sha256').update(body).digest();
  if (!checksum.equals(header.subarray(headerLength - CHECKSUM))) {
    fail('bad-checksum', 'header checksum (SHA-256) does not match');
  }

  const expect = (ok, field) => {
    if (!ok) fail('corrupt-header', `invalid ${field}`);
  };
  const appVersionLength = header[91];
  expect(appVersionLength >= 1 && FIXED_BODY + appVersionLength === body.length, 'app version length');
  const appVersion = header.subarray(92, 92 + appVersionLength).toString('latin1');
  expect(/^[\x20-\x7e]+$/.test(appVersion), 'app version');
  expect(header[12] === 1, 'payload type');
  expect(header[13] === 1, 'KDF id');
  expect(header[23] === 16, 'salt length');
  expect(header[40] === 1, 'cipher id');
  expect(header[41] === 12, 'nonce length');
  expect(header[42] === 16, 'tag length');

  const kdf = {
    memoryKiB: header.readUInt32BE(14),
    iterations: header.readUInt32BE(18),
    parallelism: header[22],
  };
  for (const [name, [min, max]] of Object.entries(KDF_BOUNDS)) {
    if (kdf[name] < min || kdf[name] > max) {
      fail('kdf-params', `KDF ${name} ${kdf[name]} is outside ${min}-${max}`);
    }
  }

  const ciphertextLength = readU64(header, 67);
  expect(Number.isSafeInteger(ciphertextLength) && ciphertextLength >= 16, 'ciphertext length');
  const createdAt = readU64(header, 59);
  expect(Number.isSafeInteger(createdAt), 'creation time');
  const rest = file.length - headerLength;
  if (rest < ciphertextLength) fail('truncated', `file is ${ciphertextLength - rest} bytes shorter than its header says`);
  if (rest > ciphertextLength) fail('trailing-data', `file has ${rest - ciphertextLength} bytes after the ciphertext`);

  return {
    header,
    ciphertext: file.subarray(headerLength),
    fields: {
      formatVersion,
      headerLength,
      payloadType: header[12],
      kdf,
      salt: header.subarray(24, 40),
      nonce: header.subarray(43, 55),
      schemaVersion: header.readUInt32BE(55),
      createdAt,
      ciphertextLength,
      keyCheck: header.subarray(75, 91),
      appVersion,
    },
  };
}

function deriveKey(passphrase, salt, kdf) {
  const out = crypto.argon2Sync('argon2id', {
    message: Buffer.from(passphrase.normalize('NFC'), 'utf8'),
    nonce: salt,
    parallelism: kdf.parallelism,
    tagLength: 48,
    memory: kdf.memoryKiB,
    passes: kdf.iterations,
  });
  return { key: out.subarray(0, 32), keyCheck: out.subarray(32) };
}

function decryptPayload(parsed, passphrase) {
  const { fields } = parsed;
  const started = process.hrtime.bigint();
  const { key, keyCheck } = deriveKey(passphrase, fields.salt, fields.kdf);
  const kdfMilliseconds = Number(process.hrtime.bigint() - started) / 1e6;
  if (!crypto.timingSafeEqual(keyCheck, fields.keyCheck)) fail('wrong-passphrase', 'wrong passphrase (key check does not match)');
  const tag = parsed.ciphertext.subarray(-16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, fields.nonce, { authTagLength: 16 });
  decipher.setAAD(parsed.header);
  decipher.setAuthTag(tag);
  try {
    const payload = Buffer.concat([decipher.update(parsed.ciphertext.subarray(0, -16)), decipher.final()]);
    return { payload, kdfMilliseconds };
  } catch {
    fail('corrupt-payload', 'decryption failed: the ciphertext or the header was changed');
  }
}

/** Decrypt a SQLCipher 4 file (raw 32-byte key) into plain SQLite bytes, in memory. */
function decryptSqlCipher(key, file) {
  if (file.length === 0 || file.length % PAGE !== 0) {
    fail('bad-database', `database copy is ${file.length} bytes, not a whole number of ${PAGE}-byte pages`);
  }
  if (file.subarray(0, 16).equals(SQLITE_HEADER)) fail('bad-database', 'database copy is not encrypted');
  const salt = file.subarray(0, SALT);
  const hmacSalt = Buffer.from(salt.map((b) => b ^ 0x3a));
  const hmacKey = crypto.pbkdf2Sync(key, hmacSalt, 2, 32, 'sha512');
  const out = Buffer.alloc(file.length);
  const pages = file.length / PAGE;
  for (let n = 0; n < pages; n++) {
    const page = file.subarray(n * PAGE, (n + 1) * PAGE);
    const offset = n === 0 ? SALT : 0;
    const ciphertext = page.subarray(offset, PAGE - RESERVE);
    const iv = page.subarray(PAGE - RESERVE, PAGE - RESERVE + IV);
    const pageNumber = Buffer.alloc(4);
    pageNumber.writeUInt32LE(n + 1);
    const mac = crypto.createHmac('sha512', hmacKey).update(ciphertext).update(iv).update(pageNumber).digest();
    if (!crypto.timingSafeEqual(mac, page.subarray(PAGE - RESERVE + IV))) {
      fail('bad-database', `database page ${n + 1} fails its HMAC (wrong inner key or damaged page)`);
    }
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    decipher.setAutoPadding(false);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    plain.copy(out, n * PAGE + offset);
    page.copy(out, n * PAGE + PAGE - RESERVE, PAGE - RESERVE); // reserved bytes, unused by SQLite
  }
  SQLITE_HEADER.copy(out, 0);
  return out;
}

/** Load plain SQLite bytes into an in-memory database and check it. */
function checkDatabase(plain, expectedSchemaVersion) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  try {
    db.deserialize(plain);
    const integrity = db.prepare('PRAGMA integrity_check').all().map((row) => row.integrity_check);
    if (integrity.length !== 1 || integrity[0] !== 'ok') {
      fail('bad-database', `integrity_check: ${integrity.join('; ')}`);
    }
    const userVersion = db.prepare('PRAGMA user_version').get().user_version;
    if (userVersion !== expectedSchemaVersion) {
      fail('bad-database', `database user_version ${userVersion} differs from the header's schema version ${expectedSchemaVersion}`);
    }
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map(({ name }) => ({
        name,
        rows: db.prepare(`SELECT count(*) AS n FROM "${name.replace(/"/g, '""')}"`).get().n,
      }));
    return { userVersion, tables, pageCount: plain.length / PAGE };
  } finally {
    db.close();
  }
}

/**
 * Inspect `file` (a Buffer) with `passphrase`. Returns a summary, or throws BackupError with a
 * `code` from docs/backup-format.md (plus `bad-database` for a damaged inner database).
 */
function inspectBackup(file, passphrase) {
  const parsed = parseBackup(file);
  const { payload, kdfMilliseconds } = decryptPayload(parsed, passphrase);
  if (payload.length < 32) fail('bad-database', 'payload is shorter than the inner key');
  const plain = decryptSqlCipher(payload.subarray(0, 32), payload.subarray(32));
  const database = checkDatabase(plain, parsed.fields.schemaVersion);
  plain.fill(0);
  payload.fill(0);
  const { fields } = parsed;
  return {
    formatVersion: fields.formatVersion,
    appVersion: fields.appVersion,
    schemaVersion: fields.schemaVersion,
    createdAt: new Date(fields.createdAt).toISOString(),
    kdf: { algorithm: 'argon2id-1.3', ...fields.kdf },
    kdfMilliseconds: Math.round(kdfMilliseconds),
    cipher: 'aes-256-gcm',
    fileBytes: file.length,
    headerBytes: fields.headerLength,
    database,
  };
}

function readStdin() {
  return fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
}

function main(argv = process.argv.slice(2), env = process.env, out = console) {
  const json = argv.includes('--json');
  const fromStdin = argv.includes('--passphrase-stdin');
  const paths = argv.filter((a) => !a.startsWith('--'));
  const unknown = argv.filter((a) => a.startsWith('--') && a !== '--json' && a !== '--passphrase-stdin');
  if (paths.length !== 1 || unknown.length > 0) {
    out.error('Usage: BACKUP_PASSPHRASE=… node scripts/inspect-backup.js [--json] [--passphrase-stdin] <file.fbak>');
    return 2;
  }
  const passphrase = fromStdin ? readStdin() : env.BACKUP_PASSPHRASE;
  if (!passphrase) {
    out.error('No passphrase: set BACKUP_PASSPHRASE or use --passphrase-stdin.');
    return 2;
  }
  let file;
  try {
    file = fs.readFileSync(paths[0]);
  } catch (error) {
    out.error(`Cannot read ${paths[0]}: ${error.message}`);
    return 2;
  }
  try {
    const summary = inspectBackup(file, passphrase);
    if (json) {
      out.log(JSON.stringify({ ok: true, ...summary }, null, 2));
    } else {
      out.log(`OK: valid backup, format ${summary.formatVersion}, app ${summary.appVersion}, schema ${summary.schemaVersion}`);
      out.log(`created ${summary.createdAt}, ${summary.fileBytes} bytes`);
      out.log(`argon2id m=${summary.kdf.memoryKiB} KiB t=${summary.kdf.iterations} p=${summary.kdf.parallelism} (${summary.kdfMilliseconds} ms here)`);
      out.log(`database: ${summary.database.pageCount} pages, integrity ok, ${summary.database.tables.length} tables`);
      for (const table of summary.database.tables) out.log(`  ${table.name}: ${table.rows} rows`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof BackupError)) throw error;
    if (json) out.log(JSON.stringify({ ok: false, code: error.code, message: error.message }));
    else out.error(`FAIL (${error.code}): ${error.message}`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { BackupError, decryptSqlCipher, inspectBackup, main, parseBackup };
