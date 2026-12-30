// Tests for scripts/inspect-backup.js (node:test, no dependencies).
//
// The fixture `fixtures/backup-v1-emulator.fbak` was exported by the release build on the Android
// emulator (vendored Argon2 C code, expo-crypto AES-GCM, SQLCipher 4.21.0) from a database with a
// test table `export_test` of 200 rows. Its passphrase is a test value, below. Decrypting it here
// cross-checks the phone's Argon2id against Node's crypto.argon2Sync (OpenSSL) and the phone's
// GCM and SQLCipher output against Node's AES and the page decryption in the script.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const { BackupError, inspectBackup, main, parseBackup } = require('./inspect-backup');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'backup-v1-emulator.fbak'));
const PASSPHRASE = 'emulator test passphrase 2026';

function code(fn) {
  try {
    fn();
  } catch (error) {
    if (error instanceof BackupError) return error.code;
    throw error;
  }
  return 'no error';
}

function headerLength(file) {
  return file.readUInt16BE(10);
}

/** Recompute the header checksum after an edit, as an attacker could. */
function fixChecksum(file) {
  const out = Buffer.from(file);
  const h = headerLength(out);
  crypto.createHash('sha256').update(out.subarray(0, h - 32)).digest().copy(out, h - 32);
  return out;
}

function argon2(passphrase, salt, m, t, p) {
  return crypto.argon2Sync('argon2id', {
    message: Buffer.from(passphrase.normalize('NFC')),
    nonce: salt,
    parallelism: p,
    tagLength: 48,
    memory: m,
    passes: t,
  });
}

/** The fixture's decrypted payload (inner key + SQLCipher file). */
function fixturePayload() {
  const { header, ciphertext, fields } = parseBackup(FIXTURE);
  const out = argon2(PASSPHRASE, fields.salt, fields.kdf.memoryKiB, fields.kdf.iterations, fields.kdf.parallelism);
  const decipher = crypto.createDecipheriv('aes-256-gcm', out.subarray(0, 32), fields.nonce);
  decipher.setAAD(header);
  decipher.setAuthTag(ciphertext.subarray(-16));
  return Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
}

/** A minimal writer that follows docs/backup-format.md, for payload-level cases. */
function writeBackup(payload, { passphrase = PASSPHRASE, schemaVersion = 0, appVersion = 'test' } = {}) {
  const m = 19456;
  const t = 1;
  const p = 1;
  const salt = crypto.randomBytes(16);
  const nonce = crypto.randomBytes(12);
  const out = argon2(passphrase, salt, m, t, p);
  const body = Buffer.alloc(92 + appVersion.length);
  Buffer.from([0x89, 0x46, 0x49, 0x54, 0x42, 0x41, 0x4b, 0x0a]).copy(body, 0);
  body.writeUInt16BE(1, 8);
  body.writeUInt16BE(body.length + 32, 10);
  body[12] = 1;
  body[13] = 1;
  body.writeUInt32BE(m, 14);
  body.writeUInt32BE(t, 18);
  body[22] = p;
  body[23] = 16;
  salt.copy(body, 24);
  body[40] = 1;
  body[41] = 12;
  body[42] = 16;
  nonce.copy(body, 43);
  body.writeUInt32BE(schemaVersion, 55);
  body.writeUInt32BE(0, 59);
  body.writeUInt32BE(Date.now() % 2 ** 32, 63);
  body.writeUInt32BE(0, 67);
  body.writeUInt32BE(payload.length + 16, 71);
  out.copy(body, 75, 32, 48);
  body[91] = appVersion.length;
  body.write(appVersion, 92, 'latin1');
  const header = Buffer.concat([body, crypto.createHash('sha256').update(body).digest()]);
  const cipher = crypto.createCipheriv('aes-256-gcm', out.subarray(0, 32), nonce);
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
}

describe('the emulator fixture', () => {
  it('is a valid backup with the default KDF settings and the seeded table', () => {
    const summary = inspectBackup(FIXTURE, PASSPHRASE);
    assert.equal(summary.formatVersion, 1);
    assert.equal(summary.appVersion, '1.0.0');
    assert.equal(summary.schemaVersion, 0);
    assert.deepEqual(summary.kdf, { algorithm: 'argon2id-1.3', memoryKiB: 65536, iterations: 3, parallelism: 1 });
    assert.equal(summary.fileBytes, FIXTURE.length);
    assert.equal(summary.database.userVersion, 0);
    assert.deepEqual(summary.database.tables, [{ name: 'export_test', rows: 200 }]);
  });

  it('contains no plaintext from the database', () => {
    assert.equal(FIXTURE.includes(Buffer.from('plaintext-marker')), false);
    assert.equal(FIXTURE.includes(Buffer.from('SQLite format 3')), false);
    // Neither does the inner layer: it is SQLCipher, not plain SQLite.
    const payload = fixturePayload();
    assert.equal(payload.includes(Buffer.from('plaintext-marker')), false);
    assert.equal(payload.subarray(32, 48).equals(Buffer.from('SQLite format 3\0')), false);
  });
});

describe('tamper detection', () => {
  it('a flipped header bit fails the checksum', () => {
    for (const offset of [12, 14, 24, 43, 55, 60, 75, 92, headerLength(FIXTURE) - 1]) {
      const file = Buffer.from(FIXTURE);
      file[offset] ^= 1;
      assert.equal(code(() => inspectBackup(file, PASSPHRASE)), 'bad-checksum', `offset ${offset}`);
    }
  });

  it('a changed header with a recomputed checksum fails GCM', () => {
    const file = Buffer.from(FIXTURE);
    file[58] ^= 1; // schema version
    assert.equal(code(() => inspectBackup(fixChecksum(file), PASSPHRASE)), 'corrupt-payload');
  });

  it('a flipped ciphertext or tag bit fails GCM', () => {
    for (const offset of [headerLength(FIXTURE), headerLength(FIXTURE) + 5000, FIXTURE.length - 1]) {
      const file = Buffer.from(FIXTURE);
      file[offset] ^= 0x40;
      assert.equal(code(() => inspectBackup(file, PASSPHRASE)), 'corrupt-payload');
    }
  });

  it('a wrong passphrase fails the key check', () => {
    assert.equal(code(() => inspectBackup(FIXTURE, `${PASSPHRASE}!`)), 'wrong-passphrase');
  });

  it('a truncated file is refused', () => {
    for (const length of [0, 9, 11, 100, headerLength(FIXTURE), FIXTURE.length - 1]) {
      const expected = length < 8 ? 'bad-magic' : 'truncated';
      assert.equal(code(() => parseBackup(FIXTURE.subarray(0, length))), expected, `length ${length}`);
    }
  });

  it('extra bytes are refused', () => {
    assert.equal(code(() => parseBackup(Buffer.concat([FIXTURE, Buffer.alloc(1)]))), 'trailing-data');
  });

  it('bad magic is refused', () => {
    const file = Buffer.from(FIXTURE);
    file[0] = 0x53; // 'S'
    assert.equal(code(() => parseBackup(file)), 'bad-magic');
  });

  it('an unknown format version is refused', () => {
    const file = Buffer.from(FIXTURE);
    file.writeUInt16BE(2, 8);
    assert.equal(code(() => parseBackup(file)), 'unsupported-version');
  });

  it('KDF settings out of bounds are refused before the KDF runs', () => {
    for (const [offset, value, size] of [
      [14, 1024, 4],
      [14, 262145, 4],
      [18, 0, 4],
      [18, 11, 4],
      [22, 0, 1],
      [22, 5, 1],
    ]) {
      const file = Buffer.from(FIXTURE);
      if (size === 4) file.writeUInt32BE(value, offset);
      else file[offset] = value;
      assert.equal(code(() => parseBackup(fixChecksum(file))), 'kdf-params', `offset ${offset} = ${value}`);
    }
  });

  it('unknown ids are corrupt-header', () => {
    for (const offset of [12, 13, 40]) {
      const file = Buffer.from(FIXTURE);
      file[offset] = 9;
      assert.equal(code(() => parseBackup(fixChecksum(file))), 'corrupt-header');
    }
  });
});

describe('payload checks', () => {
  it('a database with the wrong inner key fails page 1 HMAC', () => {
    const payload = fixturePayload();
    crypto.randomBytes(32).copy(payload, 0);
    assert.throws(() => inspectBackup(writeBackup(payload), PASSPHRASE), /page 1 fails its HMAC/);
  });

  it('a damaged database page fails its HMAC', () => {
    const payload = fixturePayload();
    payload[32 + 4096 + 100] ^= 1;
    assert.throws(() => inspectBackup(writeBackup(payload), PASSPHRASE), /page 2 fails its HMAC/);
  });

  it('a plaintext SQLite payload is refused', () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (x)');
    const plain = Buffer.from(db.serialize());
    db.close();
    assert.throws(
      () => inspectBackup(writeBackup(Buffer.concat([crypto.randomBytes(32), plain])), PASSPHRASE),
      /not encrypted/,
    );
  });

  it('a payload that is not whole pages is refused', () => {
    assert.throws(() => inspectBackup(writeBackup(crypto.randomBytes(32 + 100)), PASSPHRASE), /whole number/);
  });

  it('a schema version that differs from the database user_version is refused', () => {
    assert.throws(
      () => inspectBackup(writeBackup(fixturePayload(), { schemaVersion: 9 }), PASSPHRASE),
      /user_version 0 differs from the header's schema version 9/,
    );
  });

  it('the test writer matches the format (a re-sealed fixture payload is valid)', () => {
    const summary = inspectBackup(writeBackup(fixturePayload()), PASSPHRASE);
    assert.deepEqual(summary.database.tables, [{ name: 'export_test', rows: 200 }]);
  });
});

describe('command line', () => {
  function run(argv, env = {}) {
    const lines = { log: [], error: [] };
    const out = { log: (l) => lines.log.push(l), error: (l) => lines.error.push(l) };
    return { status: main(argv, env, out), ...lines };
  }
  const fixturePath = path.join(__dirname, 'fixtures', 'backup-v1-emulator.fbak');

  it('prints a summary and exits 0 for a valid file', () => {
    const r = run([fixturePath], { BACKUP_PASSPHRASE: PASSPHRASE });
    assert.equal(r.status, 0);
    assert.match(r.log[0], /^OK: valid backup, format 1, app 1\.0\.0, schema 0$/);
    assert.ok(r.log.some((l) => l.includes('export_test: 200 rows')));
  });

  it('prints JSON with --json', () => {
    const r = run(['--json', fixturePath], { BACKUP_PASSPHRASE: PASSPHRASE });
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.log.join('\n')).ok, true);
    const bad = run(['--json', fixturePath], { BACKUP_PASSPHRASE: 'nope nope nope' });
    assert.equal(bad.status, 1);
    assert.deepEqual(JSON.parse(bad.log[0]).code, 'wrong-passphrase');
  });

  it('exits 1 with the error code for an invalid file, without echoing the passphrase', () => {
    const r = run([fixturePath], { BACKUP_PASSPHRASE: 'wrong passphrase here' });
    assert.equal(r.status, 1);
    assert.match(r.error[0], /^FAIL \(wrong-passphrase\)/);
    assert.equal(r.error.join('').includes('wrong passphrase here'), false);
  });

  it('exits 2 for usage errors', () => {
    assert.equal(run([], { BACKUP_PASSPHRASE: 'x' }).status, 2);
    assert.equal(run([fixturePath, fixturePath], { BACKUP_PASSPHRASE: 'x' }).status, 2);
    assert.equal(run(['--passphrase', 'x', fixturePath], {}).status, 2);
    assert.equal(run([fixturePath], {}).status, 2);
    assert.equal(run([path.join(__dirname, 'fixtures', 'missing.fbak')], { BACKUP_PASSPHRASE: 'x' }).status, 2);
  });

  it('runs as a CLI with the passphrase on stdin', () => {
    const { spawnSync } = require('node:child_process');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'inspect-backup.js'), '--passphrase-stdin', fixturePath], {
      input: `${PASSPHRASE}\n`,
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^OK: valid backup/);
  });
});
