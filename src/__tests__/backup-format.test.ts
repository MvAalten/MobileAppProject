import * as nodeCrypto from 'node:crypto';

import { decryptBackup, encryptBackup, passphraseBytes } from '@/backup/crypto';
import {
  assertKdfParams,
  BackupFormatError,
  concatBytes,
  DEFAULT_KDF_PARAMS,
  encodeHeaderBody,
  KDF_BOUNDS,
  kdfParamProblems,
  MAGIC,
  MAX_HEADER_BYTES,
  MIN_HEADER_BYTES,
  parseBackup,
  type BackupErrorCode,
  type HeaderFields,
} from '@/backup/format';

import { FAST_KDF, nodeBackupCrypto } from './helpers/node-backup-crypto';

const sha256 = nodeBackupCrypto.sha256;
const PASSPHRASE = 'correct horse battery staple';
const PAYLOAD = new Uint8Array(32 + 4096 * 2).map((_, i) => (i * 7 + 3) & 0xff);

function fields(overrides: Partial<HeaderFields> = {}): HeaderFields {
  return {
    kdf: { ...FAST_KDF },
    salt: new Uint8Array(16).fill(0x11),
    nonce: new Uint8Array(12).fill(0x22),
    keyCheck: new Uint8Array(16).fill(0x33),
    schemaVersion: 7,
    createdAt: Date.UTC(2026, 11, 28, 15, 30),
    ciphertextLength: 100,
    appVersion: '1.0.0',
    ...overrides,
  };
}

async function header(overrides: Partial<HeaderFields> = {}): Promise<Uint8Array> {
  const body = encodeHeaderBody(fields(overrides));
  return concatBytes(body, await sha256(body));
}

/** A header plus `length` bytes, as a file. */
async function fileWithCiphertext(overrides: Partial<HeaderFields> = {}, length = 100) {
  return concatBytes(await header({ ciphertextLength: length, ...overrides }), new Uint8Array(length));
}

let sealed: Uint8Array;
beforeAll(async () => {
  sealed = await encryptBackup(nodeBackupCrypto, PAYLOAD, PASSPHRASE, {
    schemaVersion: 3,
    appVersion: '1.2.3',
    createdAt: 1_766_000_000_000,
    kdf: FAST_KDF,
  });
});

async function expectCode(promise: Promise<unknown>, code: BackupErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BackupFormatError);
  expect((error as BackupFormatError).code).toBe(code);
  expect((error as Error).message).not.toContain(PASSPHRASE);
}

/** Recompute the checksum after editing the header, as an attacker could. */
async function withFixedChecksum(file: Uint8Array): Promise<Uint8Array> {
  const out = file.slice();
  const headerLength = new DataView(out.buffer).getUint16(10);
  out.set(await sha256(out.subarray(0, headerLength - 32)), headerLength - 32);
  return out;
}

describe('header layout', () => {
  it('round-trips every field', async () => {
    const bytes = await fileWithCiphertext({}, 100);
    const parsed = await parseBackup(bytes, sha256);
    expect(parsed.header).toEqual({
      formatVersion: 1,
      payloadType: 1,
      kdf: FAST_KDF,
      salt: new Uint8Array(16).fill(0x11),
      nonce: new Uint8Array(12).fill(0x22),
      schemaVersion: 7,
      createdAt: Date.UTC(2026, 11, 28, 15, 30),
      ciphertextLength: 100,
      keyCheck: new Uint8Array(16).fill(0x33),
      appVersion: '1.0.0',
    });
    expect(parsed.headerBytes.length).toBe(124 + 5);
    expect(parsed.ciphertext.length).toBe(100);
  });

  it('writes the documented bytes (docs/backup-format.md)', async () => {
    const h = await header({ kdf: { memoryKiB: 65536, iterations: 3, parallelism: 1 } });
    const hex = Buffer.from(h).toString('hex');
    expect(hex.slice(0, 16)).toBe('8946495442414b0a');
    expect(hex.slice(16, 24)).toBe('0001' + '0081'); // version 1, header length 129
    expect(hex.slice(24, 28)).toBe('0101'); // payload type 1, KDF 1
    expect(hex.slice(28, 46)).toBe('00010000' + '00000003' + '01'); // m, t, p
    expect(h[23]).toBe(16);
    expect([h[40], h[41], h[42]]).toEqual([1, 12, 16]);
    expect(Buffer.from(h.subarray(92, 97)).toString('latin1')).toBe('1.0.0');
    expect(h[91]).toBe(5);
    const body = h.subarray(0, h.length - 32);
    expect(Buffer.from(h.subarray(h.length - 32)).toString('hex')).toBe(
      nodeCrypto.createHash('sha256').update(body).digest('hex'),
    );
  });

  it('keeps values that need more than 32 bits', async () => {
    const big = 2 ** 40 + 5;
    const parsed = await parseBackup(
      concatBytes(await header({ createdAt: big, ciphertextLength: 20 }), new Uint8Array(20)),
      sha256,
    );
    expect(parsed.header.createdAt).toBe(big);
  });

  it('accepts app versions from 1 to 64 printable ASCII characters only', async () => {
    expect((await parseBackup(await fileWithCiphertext({ appVersion: 'x' }), sha256)).header.appVersion).toBe('x');
    const longest = 'v'.repeat(64);
    const parsed = await parseBackup(await fileWithCiphertext({ appVersion: longest }), sha256);
    expect(parsed.headerBytes.length).toBe(MAX_HEADER_BYTES);
    for (const bad of ['', 'v'.repeat(65), '1.0\n', 'versión']) {
      expect(() => encodeHeaderBody(fields({ appVersion: bad }))).toThrow(BackupFormatError);
    }
    expect(MIN_HEADER_BYTES).toBe(125);
  });

  it('refuses wrong salt, nonce and key-check sizes when writing', () => {
    expect(() => encodeHeaderBody(fields({ salt: new Uint8Array(15) }))).toThrow(/salt/);
    expect(() => encodeHeaderBody(fields({ nonce: new Uint8Array(16) }))).toThrow(/nonce/);
    expect(() => encodeHeaderBody(fields({ keyCheck: new Uint8Array(32) }))).toThrow(/key check/);
    expect(() => encodeHeaderBody(fields({ schemaVersion: -1 }))).toThrow(/schema/);
    expect(() => encodeHeaderBody(fields({ schemaVersion: 2 ** 32 }))).toThrow(/schema/);
    expect(() => encodeHeaderBody(fields({ ciphertextLength: 15 }))).toThrow(/ciphertext/);
  });
});

describe('encrypt and decrypt', () => {
  it('round-trips the payload and the header fields', async () => {
    const { header: h, payload } = await decryptBackup(nodeBackupCrypto, sealed, PASSPHRASE);
    expect(payload).toEqual(PAYLOAD);
    expect(h.schemaVersion).toBe(3);
    expect(h.appVersion).toBe('1.2.3');
    expect(h.createdAt).toBe(1_766_000_000_000);
    expect(h.kdf).toEqual(FAST_KDF);
    expect(h.ciphertextLength).toBe(PAYLOAD.length + 16);
    expect(sealed.length).toBe(129 + PAYLOAD.length + 16);
  });

  it('uses a fresh salt and nonce for every file', async () => {
    const again = await encryptBackup(nodeBackupCrypto, PAYLOAD, PASSPHRASE, {
      schemaVersion: 3,
      appVersion: '1.2.3',
      kdf: FAST_KDF,
    });
    const a = (await parseBackup(sealed, sha256)).header;
    const b = (await parseBackup(again, sha256)).header;
    expect(a.salt).not.toEqual(b.salt);
    expect(a.nonce).not.toEqual(b.nonce);
  });

  it('is standard AES-256-GCM over the whole header, with the key from Argon2id', async () => {
    const parsed = await parseBackup(sealed, sha256);
    const out = nodeCrypto.argon2Sync('argon2id', {
      message: Buffer.from(PASSPHRASE),
      nonce: Buffer.from(parsed.header.salt),
      parallelism: 1,
      tagLength: 48,
      memory: FAST_KDF.memoryKiB,
      passes: FAST_KDF.iterations,
    });
    expect(Buffer.from(parsed.header.keyCheck)).toEqual(out.subarray(32));
    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', out.subarray(0, 32), parsed.header.nonce);
    decipher.setAAD(parsed.headerBytes);
    decipher.setAuthTag(parsed.ciphertext.subarray(-16));
    const plain = Buffer.concat([decipher.update(parsed.ciphertext.subarray(0, -16)), decipher.final()]);
    expect(new Uint8Array(plain)).toEqual(PAYLOAD);
  });

  it('normalises the passphrase to NFC before UTF-8', async () => {
    expect(passphraseBytes('café')).toEqual(passphraseBytes('café'));
    const file = await encryptBackup(nodeBackupCrypto, PAYLOAD, 'café au lait 1234', {
      schemaVersion: 0,
      appVersion: '1',
      kdf: FAST_KDF,
    });
    const { payload } = await decryptBackup(nodeBackupCrypto, file, 'café au lait 1234');
    expect(payload).toEqual(PAYLOAD);
  });

  it('defaults to 64 MiB, 3 passes, 1 lane', () => {
    expect(DEFAULT_KDF_PARAMS).toEqual({ memoryKiB: 65536, iterations: 3, parallelism: 1 });
    expect(kdfParamProblems(DEFAULT_KDF_PARAMS)).toEqual([]);
  });
});

describe('tamper detection', () => {
  it('a flipped bit anywhere in the header body fails the checksum', async () => {
    const headerLength = (await parseBackup(sealed, sha256)).headerBytes.length;
    // Skip the magic and the version (their own errors, below) and the length field.
    for (let offset = 12; offset < headerLength; offset++) {
      const file = sealed.slice();
      file[offset] ^= 0x01;
      await expectCode(decryptBackup(nodeBackupCrypto, file, PASSPHRASE), 'bad-checksum');
    }
  });

  it('a changed header with a recomputed checksum fails GCM (the header is the AAD)', async () => {
    const file = sealed.slice();
    file[58] ^= 0x01; // schema version, low byte
    await expectCode(decryptBackup(nodeBackupCrypto, await withFixedChecksum(file), PASSPHRASE), 'corrupt-payload');
  });

  it('a changed salt with a recomputed checksum is reported as a wrong passphrase', async () => {
    const file = sealed.slice();
    file[24] ^= 0x01;
    await expectCode(decryptBackup(nodeBackupCrypto, await withFixedChecksum(file), PASSPHRASE), 'wrong-passphrase');
  });

  it('a flipped bit in the ciphertext or the tag fails GCM', async () => {
    for (const offset of [129, 129 + 40, sealed.length - 17, sealed.length - 1]) {
      const file = sealed.slice();
      file[offset] ^= 0x80;
      await expectCode(decryptBackup(nodeBackupCrypto, file, PASSPHRASE), 'corrupt-payload');
    }
  });

  it('a wrong passphrase fails the key check before any decryption', async () => {
    const decrypt = jest.spyOn(nodeBackupCrypto, 'aesGcmDecrypt');
    await expectCode(decryptBackup(nodeBackupCrypto, sealed, 'correct horse battery stapler'), 'wrong-passphrase');
    expect(decrypt).not.toHaveBeenCalled();
    decrypt.mockRestore();
  });

  it('a truncated file is refused, wherever it was cut', async () => {
    for (const length of [10, 12, 60, 128, 129, 130, sealed.length - 1]) {
      await expectCode(decryptBackup(nodeBackupCrypto, sealed.slice(0, length), PASSPHRASE), 'truncated');
    }
  });

  it('extra bytes after the ciphertext are refused', async () => {
    await expectCode(
      decryptBackup(nodeBackupCrypto, concatBytes(sealed, Uint8Array.of(0)), PASSPHRASE),
      'trailing-data',
    );
  });

  it('bad magic: other files, an empty file, and a single changed magic byte', async () => {
    const sqlite = new TextEncoder().encode('SQLite format 3\u0000' + 'x'.repeat(200));
    for (const file of [new Uint8Array(0), sqlite, Uint8Array.of(0x89, 0x46)]) {
      await expectCode(parseBackup(file, sha256), 'bad-magic');
    }
    for (let i = 0; i < MAGIC.length; i++) {
      const file = sealed.slice();
      file[i] ^= 0x20;
      await expectCode(parseBackup(file, sha256), 'bad-magic');
    }
  });

  it('an unknown format version is refused before the checksum, as "update the app"', async () => {
    for (const version of [0, 2, 0x0100, 0xffff]) {
      const file = sealed.slice();
      new DataView(file.buffer).setUint16(8, version);
      const error = await parseBackup(file, sha256).catch((e: BackupFormatError) => e);
      expect((error as BackupFormatError).code).toBe('unsupported-version');
      expect((error as Error).message).toMatch(/newer version of the app/);
    }
  });

  it('a header length outside the allowed range is corrupt', async () => {
    for (const length of [0, MIN_HEADER_BYTES - 1, MAX_HEADER_BYTES + 1]) {
      const file = sealed.slice();
      new DataView(file.buffer).setUint16(10, length);
      await expectCode(parseBackup(file, sha256), 'corrupt-header');
    }
  });

  it('unknown ids and lengths with a valid checksum are corrupt-header', async () => {
    for (const [offset, value] of [
      [12, 2], // payload type
      [13, 2], // KDF id
      [23, 8], // salt length
      [40, 2], // AEAD id
      [41, 16], // nonce length
      [42, 12], // tag length
      [91, 4], // app version length
    ] as const) {
      const file = sealed.slice();
      file[offset] = value;
      await expectCode(parseBackup(await withFixedChecksum(file), sha256), 'corrupt-header');
    }
  });

  it('a ciphertext length that disagrees with the file is refused', async () => {
    const shorter = sealed.slice();
    const view = new DataView(shorter.buffer);
    view.setUint32(71, view.getUint32(71) + 1);
    await expectCode(parseBackup(await withFixedChecksum(shorter), sha256), 'truncated');
    const huge = sealed.slice();
    new DataView(huge.buffer).setUint32(67, 0xffffffff);
    await expectCode(parseBackup(await withFixedChecksum(huge), sha256), 'corrupt-header');
  });

  it('runs no KDF for a file that fails a passphrase-free check', async () => {
    const kdf = jest.spyOn(nodeBackupCrypto, 'argon2id');
    const file = sealed.slice();
    file[50] ^= 1;
    await expectCode(decryptBackup(nodeBackupCrypto, file, PASSPHRASE), 'bad-checksum');
    expect(kdf).not.toHaveBeenCalled();
    kdf.mockRestore();
  });
});

describe('KDF parameter bounds', () => {
  const { memoryKiB: m, iterations: t, parallelism: p } = KDF_BOUNDS;

  it.each([
    ['memory at the minimum', { memoryKiB: m.min, iterations: 1, parallelism: 1 }],
    ['memory at the maximum', { memoryKiB: m.max, iterations: 1, parallelism: 1 }],
    ['iterations at the maximum', { memoryKiB: m.min, iterations: t.max, parallelism: 1 }],
    ['parallelism at the maximum', { memoryKiB: m.min, iterations: 1, parallelism: p.max }],
  ])('accepts %s', (_name, params) => {
    expect(kdfParamProblems(params)).toEqual([]);
    expect(() => assertKdfParams(params)).not.toThrow();
  });

  it.each([
    ['memory below the minimum', { memoryKiB: m.min - 1, iterations: 3, parallelism: 1 }],
    ['memory above the maximum', { memoryKiB: m.max + 1, iterations: 3, parallelism: 1 }],
    ['zero iterations', { memoryKiB: 65536, iterations: 0, parallelism: 1 }],
    ['too many iterations', { memoryKiB: 65536, iterations: t.max + 1, parallelism: 1 }],
    ['zero parallelism', { memoryKiB: 65536, iterations: 3, parallelism: 0 }],
    ['too much parallelism', { memoryKiB: 65536, iterations: 3, parallelism: p.max + 1 }],
    ['a fraction', { memoryKiB: 65536.5, iterations: 3, parallelism: 1 }],
    ['NaN', { memoryKiB: NaN, iterations: 3, parallelism: 1 }],
  ])('refuses %s, when writing and when reading', async (_name, params) => {
    expect(kdfParamProblems(params).length).toBeGreaterThan(0);
    expect(() => encodeHeaderBody(fields({ kdf: params }))).toThrow(BackupFormatError);
    await expectCode(
      encryptBackup(nodeBackupCrypto, PAYLOAD, PASSPHRASE, { schemaVersion: 0, appVersion: '1', kdf: params }),
      'kdf-params',
    );
    if (!Number.isInteger(params.memoryKiB)) return;
    // Write a file with valid bounds, then patch in the bad value (u32 m and t, u8 p).
    const file = await fileWithCiphertext();
    const view = new DataView(file.buffer);
    view.setUint32(14, params.memoryKiB);
    view.setUint32(18, params.iterations);
    view.setUint8(22, params.parallelism);
    await expectCode(parseBackup(await withFixedChecksum(file), sha256), 'kdf-params');
  });

  it('refuses bad parameters before running the KDF', async () => {
    const kdf = jest.spyOn(nodeBackupCrypto, 'argon2id');
    await expect(
      encryptBackup(nodeBackupCrypto, PAYLOAD, PASSPHRASE, {
        schemaVersion: 0,
        appVersion: '1',
        kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1 },
      }),
    ).rejects.toThrow(BackupFormatError);
    expect(kdf).not.toHaveBeenCalled();
    kdf.mockRestore();
  });
});

describe('crypto results are checked', () => {
  it('refuses a KDF that returns the wrong length, and zeroes the password bytes', async () => {
    let seen: Uint8Array | undefined;
    const broken = {
      ...nodeBackupCrypto,
      argon2id: async (password: Uint8Array) => {
        seen = password;
        return new Uint8Array(32);
      },
    };
    await expect(
      encryptBackup(broken, PAYLOAD, PASSPHRASE, { schemaVersion: 0, appVersion: '1', kdf: FAST_KDF }),
    ).rejects.toThrow(/wrong number of bytes/);
    expect(seen?.every((b) => b === 0)).toBe(true);
  });

  it('refuses an RNG that returns the wrong length', async () => {
    const broken = { ...nodeBackupCrypto, randomBytes: async () => new Uint8Array(4) };
    await expect(
      encryptBackup(broken, PAYLOAD, PASSPHRASE, { schemaVersion: 0, appVersion: '1', kdf: FAST_KDF }),
    ).rejects.toThrow(/random/);
  });
});
