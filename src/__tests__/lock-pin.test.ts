import { pbkdf2Sync } from 'node:crypto';

import {
  constantTimeEqual,
  hashPin,
  HASH_BYTES,
  isValidPin,
  parsePinRecord,
  PBKDF2_ITERATIONS,
  PinRecordError,
  SALT_BYTES,
  toHex,
  verifyPin,
} from '@/lock/pin';

import { nodeDerive } from './lock-test-backend';

jest.setTimeout(30_000);

const salt = new Uint8Array(SALT_BYTES).map((_, i) => i);
const saltHex = toHex(salt);

function crypto() {
  return { derive: jest.fn(nodeDerive), randomBytes: jest.fn(async () => salt.slice()) };
}

describe('isValidPin', () => {
  it.each(['1234', '00000000', '9876543'])('accepts %s', (pin) => {
    expect(isValidPin(pin)).toBe(true);
  });

  it.each(['', '123', '123456789', '12a4', ' 1234', '1234 ', '١٢٣٤', '12.4', '-123'])('rejects %j', (pin) => {
    expect(isValidPin(pin)).toBe(false);
  });
});

describe('hashPin', () => {
  it('stores PBKDF2-HMAC-SHA256 with the configured iterations, a random salt and 32 bytes', async () => {
    const c = crypto();
    const record = await hashPin('482915', c);
    const expected = pbkdf2Sync('482915', Buffer.from(salt), PBKDF2_ITERATIONS, HASH_BYTES, 'sha256').toString('hex');
    expect(record).toBe(`pbkdf2-sha256$${PBKDF2_ITERATIONS}$${saltHex}$${expected}`);
    expect(c.randomBytes).toHaveBeenCalledWith(16);
  });

  it('uses at least 600,000 iterations (OWASP 2023 for PBKDF2-SHA256)', () => {
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);
  });

  it('gives different records for the same PIN with different salts', async () => {
    let n = 0;
    const c = { derive: nodeDerive, randomBytes: async (count: number) => new Uint8Array(count).fill(++n) };
    expect(await hashPin('1234', c)).not.toBe(await hashPin('1234', c));
  });

  it('runs the known-answer test before hashing and refuses a KDF that fails it', async () => {
    const derive = jest.fn(async () => '00'.repeat(32));
    await expect(hashPin('1234', { derive, randomBytes: async () => salt })).rejects.toThrow(PinRecordError);
    expect(derive).toHaveBeenCalledTimes(1);
    expect(derive).toHaveBeenCalledWith('password', '73616c74', 2, 32);
  });

  it('rejects an invalid PIN without running the KDF', async () => {
    const c = crypto();
    await expect(hashPin('123', c)).rejects.toThrow(RangeError);
    expect(c.derive).not.toHaveBeenCalled();
  });

  it.each([new Uint8Array(15), new Uint8Array(17), [1, 2, 3] as unknown as Uint8Array])(
    'rejects a wrong salt from the random number generator',
    async (bytes) => {
      await expect(hashPin('1234', { derive: nodeDerive, randomBytes: async () => bytes })).rejects.toThrow(
        PinRecordError,
      );
    },
  );

  it('rejects a KDF result that is not 32 bytes of hex, and never puts the PIN in the error', async () => {
    const derive = jest.fn(async (p: string, s: string, i: number, k: number) =>
      i === 2 ? nodeDerive(p, s, i, k) : 'xyz',
    );
    const error = await hashPin('582913', { derive, randomBytes: async () => salt }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(PinRecordError);
    expect(String((error as Error).message)).not.toContain('582913');
  });
});

describe('verifyPin', () => {
  let record: string;
  beforeAll(async () => {
    record = await hashPin('482915', crypto());
  });

  it('accepts the right PIN and rejects others', async () => {
    const c = crypto();
    expect(await verifyPin('482915', record, c)).toBe(true);
    expect(await verifyPin('482916', record, c)).toBe(false);
    expect(await verifyPin('4829150', record, c)).toBe(false);
  });

  it('uses the iteration count and salt stored in the record', async () => {
    const otherSalt = 'ff'.repeat(16);
    const hash = pbkdf2Sync('1234', Buffer.from(otherSalt, 'hex'), 200_000, 32, 'sha256').toString('hex');
    const c = crypto();
    expect(await verifyPin('1234', `pbkdf2-sha256$200000$${otherSalt}$${hash}`, c)).toBe(true);
    expect(c.derive).toHaveBeenLastCalledWith('1234', otherSalt, 200_000, 32);
  });

  it('returns false for input that is not a PIN, without the KDF', async () => {
    const c = crypto();
    expect(await verifyPin('48a915', record, c)).toBe(false);
    expect(c.derive).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['unknown prefix', record_('argon2id', '600000', 'aa'.repeat(16), 'bb'.repeat(32))],
    ['too few parts', 'pbkdf2-sha256$600000$aa'],
    ['too few iterations', record_('pbkdf2-sha256', '1000', 'aa'.repeat(16), 'bb'.repeat(32))],
    ['too many iterations', record_('pbkdf2-sha256', '20000000', 'aa'.repeat(16), 'bb'.repeat(32))],
    ['non-numeric iterations', record_('pbkdf2-sha256', '6e5', 'aa'.repeat(16), 'bb'.repeat(32))],
    ['short salt', record_('pbkdf2-sha256', '600000', 'aa'.repeat(15), 'bb'.repeat(32))],
    ['uppercase salt', record_('pbkdf2-sha256', '600000', 'AA'.repeat(16), 'bb'.repeat(32))],
    ['short hash', record_('pbkdf2-sha256', '600000', 'aa'.repeat(16), 'bb'.repeat(31))],
    ['non-hex hash', record_('pbkdf2-sha256', '600000', 'aa'.repeat(16), 'zz'.repeat(32))],
  ])('throws PinRecordError for a corrupt record (%s)', async (_name, bad) => {
    await expect(verifyPin('1234', bad, crypto())).rejects.toThrow(PinRecordError);
    expect(() => parsePinRecord(bad)).toThrow(PinRecordError);
  });
});

function record_(prefix: string, iterations: string, salt: string, hash: string) {
  return `${prefix}$${iterations}$${salt}$${hash}`;
}

describe('constantTimeEqual', () => {
  it('compares whole strings', () => {
    expect(constantTimeEqual('abcd', 'abcd')).toBe(true);
    expect(constantTimeEqual('abcd', 'abce')).toBe(false);
    expect(constantTimeEqual('bbcd', 'abcd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('abcd', 'abc')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(constantTimeEqual('', 'a')).toBe(false);
  });

  it('reads every character instead of stopping at the first difference', () => {
    const a = 'a'.repeat(64);
    const b = 'b' + 'a'.repeat(63);
    const spy = jest.spyOn(String.prototype, 'charCodeAt');
    constantTimeEqual(a, b);
    expect(spy).toHaveBeenCalledTimes(128);
    spy.mockRestore();
  });
});
