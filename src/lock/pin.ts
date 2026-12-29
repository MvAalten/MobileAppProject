/**
 * PIN rules and the stored PIN record: a slow, salted PBKDF2-HMAC-SHA256 hash. Plain
 * TypeScript; the KDF and the random bytes come in as functions, so tests run the same code
 * with Node's crypto.
 */

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;

/** PBKDF2-HMAC-SHA256 iterations for new PINs (OWASP 2023 recommendation for SHA-256). */
export const PBKDF2_ITERATIONS = 600_000;
export const SALT_BYTES = 16;
export const HASH_BYTES = 32;

/** Iteration bounds a stored record may have. Outside them the record is rejected as corrupt. */
const MIN_STORED_ITERATIONS = 100_000;
const MAX_STORED_ITERATIONS = 10_000_000;

const RECORD_PREFIX = 'pbkdf2-sha256';

export type Derive = (
  password: string,
  saltHex: string,
  iterations: number,
  keyBytes: number,
) => Promise<string>;

export type PinCrypto = {
  derive: Derive;
  randomBytes: (count: number) => Promise<Uint8Array>;
};

/** A malformed PIN record, or a KDF that gives wrong results. Never contains the PIN. */
export class PinRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PinRecordError';
  }
}

/** 4 to 8 ASCII digits. */
export function isValidPin(pin: string): boolean {
  return /^[0-9]{4,8}$/.test(pin);
}

export function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * Compares two lowercase hex strings in time that depends only on their lengths, not on
 * where they differ. (JavaScript gives no hard guarantee, but there is no early exit.)
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0);
  }
  return diff === 0;
}

type PinRecord = { iterations: number; saltHex: string; hashHex: string };

const HEX = /^[0-9a-f]+$/;

/** Parses `pbkdf2-sha256$<iterations>$<salt hex>$<hash hex>`. */
export function parsePinRecord(record: string): PinRecord {
  const parts = record.split('$');
  if (parts.length !== 4 || parts[0] !== RECORD_PREFIX) {
    throw new PinRecordError('The stored PIN record has an unknown format.');
  }
  const [, iterationsText, saltHex, hashHex] = parts;
  const iterations = /^[0-9]{1,9}$/.test(iterationsText) ? Number(iterationsText) : NaN;
  if (!(iterations >= MIN_STORED_ITERATIONS && iterations <= MAX_STORED_ITERATIONS)) {
    throw new PinRecordError('The stored PIN record has an invalid iteration count.');
  }
  if (saltHex.length !== SALT_BYTES * 2 || !HEX.test(saltHex)) {
    throw new PinRecordError('The stored PIN record has an invalid salt.');
  }
  if (hashHex.length !== HASH_BYTES * 2 || !HEX.test(hashHex)) {
    throw new PinRecordError('The stored PIN record has an invalid hash.');
  }
  return { iterations, saltHex, hashHex };
}

/**
 * Known-answer test for the KDF: PBKDF2-HMAC-SHA256("password", "salt", 2 iterations, 32
 * bytes), the same value as Node's `crypto.pbkdf2Sync` and other standard implementations.
 * Run once before the first real hash, so a broken native KDF can never write or check a
 * PIN record that another implementation could not reproduce.
 */
const KAT = {
  password: 'password',
  saltHex: toHex(new Uint8Array([0x73, 0x61, 0x6c, 0x74])),
  iterations: 2,
  keyBytes: 32,
  expected: 'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43',
};

const checkedKdfs = new WeakSet<Derive>();

async function checkKdf(derive: Derive): Promise<void> {
  if (checkedKdfs.has(derive)) return;
  const result = await derive(KAT.password, KAT.saltHex, KAT.iterations, KAT.keyBytes);
  if (result !== KAT.expected) {
    throw new PinRecordError('The PBKDF2 self-test failed.');
  }
  checkedKdfs.add(derive);
}

/** Hashes a new PIN with a fresh random salt and returns the record to store. */
export async function hashPin(pin: string, crypto: PinCrypto): Promise<string> {
  if (!isValidPin(pin)) throw new RangeError('A PIN has 4 to 8 digits.');
  await checkKdf(crypto.derive);
  const salt = await crypto.randomBytes(SALT_BYTES);
  if (!(salt instanceof Uint8Array) || salt.length !== SALT_BYTES) {
    throw new PinRecordError('The random number generator returned the wrong number of bytes.');
  }
  const saltHex = toHex(salt);
  const hashHex = await crypto.derive(pin, saltHex, PBKDF2_ITERATIONS, HASH_BYTES);
  if (hashHex.length !== HASH_BYTES * 2 || !HEX.test(hashHex)) {
    throw new PinRecordError('The KDF returned an invalid hash.');
  }
  return `${RECORD_PREFIX}$${PBKDF2_ITERATIONS}$${saltHex}$${hashHex}`;
}

/**
 * True if `pin` matches the record. Uses the record's own iteration count and salt.
 * Throws `PinRecordError` for a corrupt record. Input that is not a valid PIN is false
 * without running the KDF.
 */
export async function verifyPin(pin: string, record: string, crypto: Pick<PinCrypto, 'derive'>): Promise<boolean> {
  const parsed = parsePinRecord(record);
  if (!isValidPin(pin)) return false;
  await checkKdf(crypto.derive);
  const hashHex = await crypto.derive(pin, parsed.saltHex, parsed.iterations, HASH_BYTES);
  return constantTimeEqual(hashHex, parsed.hashHex);
}
