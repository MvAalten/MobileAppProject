/**
 * The encrypted backup file, format version 1. Pure code: no device modules, so Jest and the
 * import ticket can use it as is. The byte layout is documented in docs/backup-format.md;
 * keep the two in sync. `scripts/inspect-backup.js` is a second, independent reader.
 *
 * File = header || AES-256-GCM ciphertext || 16-byte tag. The whole header (checksum included)
 * is the GCM additional data, so changing any header byte makes decryption fail.
 */

/** "\x89FITBAK\n": a non-ASCII first byte (like PNG) so text tools don't treat it as text. */
export const MAGIC = Uint8Array.of(0x89, 0x46, 0x49, 0x54, 0x42, 0x41, 0x4b, 0x0a);
export const FORMAT_VERSION = 1;

/** Payload type 1: the 32-byte raw key of a SQLCipher 4 database, then that database file. */
export const PAYLOAD_SQLCIPHER_DB = 1;
/** KDF id 1: Argon2id, version 1.3 (0x13), raw output, no secret and no associated data. */
export const KDF_ARGON2ID_13 = 1;
/** AEAD id 1: AES-256-GCM. */
export const AEAD_AES_256_GCM = 1;

export const SALT_BYTES = 16;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const KEY_BYTES = 32;
export const KEY_CHECK_BYTES = 16;
/** Argon2id output: the AES key, then the key check. */
export const KDF_OUTPUT_BYTES = KEY_BYTES + KEY_CHECK_BYTES;
export const CHECKSUM_BYTES = 32;
export const MAX_APP_VERSION_BYTES = 64;

/** Offsets of the fixed part of the header (docs/backup-format.md, "Header"). */
const OFFSET = {
  magic: 0,
  formatVersion: 8,
  headerLength: 10,
  payloadType: 12,
  kdfId: 13,
  memoryKiB: 14,
  iterations: 18,
  parallelism: 22,
  saltLength: 23,
  salt: 24,
  aeadId: 40,
  nonceLength: 41,
  tagLength: 42,
  nonce: 43,
  schemaVersion: 55,
  createdAt: 59,
  ciphertextLength: 67,
  keyCheck: 75,
  appVersionLength: 91,
  appVersion: 92,
} as const;

/** Header bytes without the app version: the fixed fields plus the checksum. */
const FIXED_HEADER_BYTES = OFFSET.appVersion + CHECKSUM_BYTES;
export const MIN_HEADER_BYTES = FIXED_HEADER_BYTES + 1;
export const MAX_HEADER_BYTES = FIXED_HEADER_BYTES + MAX_APP_VERSION_BYTES;

export type KdfParams = {
  /** Argon2 memory in KiB. */
  memoryKiB: number;
  /** Argon2 passes over the memory. */
  iterations: number;
  /** Argon2 lanes. */
  parallelism: number;
};

/**
 * What the app writes: 64 MiB, 3 passes, 1 lane (RFC 9106's second recommended option, with
 * one lane because the native code runs single-threaded). Measured times: docs/decisions.md.
 */
export const DEFAULT_KDF_PARAMS: Readonly<KdfParams> = Object.freeze({
  memoryKiB: 64 * 1024,
  iterations: 3,
  parallelism: 1,
});

/**
 * What a reader accepts. The lower bounds stop a file with weakened settings (OWASP's
 * minimum for Argon2id is 19 MiB with 2 passes; 19 MiB with 1 pass is allowed here but never
 * written). The upper bounds stop a crafted file from making the phone allocate gigabytes or
 * run the KDF for minutes before the passphrase can even be checked.
 */
export const KDF_BOUNDS = Object.freeze({
  memoryKiB: Object.freeze({ min: 19 * 1024, max: 256 * 1024 }),
  iterations: Object.freeze({ min: 1, max: 10 }),
  parallelism: Object.freeze({ min: 1, max: 4 }),
});

export type BackupHeader = {
  formatVersion: number;
  payloadType: number;
  kdf: KdfParams;
  salt: Uint8Array;
  nonce: Uint8Array;
  /** The database's `PRAGMA user_version` when it was exported. */
  schemaVersion: number;
  /** Milliseconds since the Unix epoch (UTC). */
  createdAt: number;
  /** Length of the ciphertext including the 16-byte GCM tag. */
  ciphertextLength: number;
  keyCheck: Uint8Array;
  /** The app's version string, printable ASCII. */
  appVersion: string;
};

export type BackupErrorCode =
  /** Not a backup file. */
  | 'bad-magic'
  /** A backup in a format version this app does not know (made by a newer app). */
  | 'unsupported-version'
  /** The header is damaged: the checksum does not match. */
  | 'bad-checksum'
  /** A header field has a value that format version 1 does not allow. */
  | 'corrupt-header'
  /** The KDF settings are outside `KDF_BOUNDS`. */
  | 'kdf-params'
  /** The file is shorter than its header says. */
  | 'truncated'
  /** The file is longer than its header says. */
  | 'trailing-data'
  /** The key check does not match: almost certainly the wrong passphrase. */
  | 'wrong-passphrase'
  /** The key check matched but decryption failed: the ciphertext or header was changed. */
  | 'corrupt-payload'
  /** A value given to the encoder is not valid (a programming error, not a bad file). */
  | 'invalid-input';

const MESSAGES: Record<BackupErrorCode, string> = {
  'bad-magic': 'This is not a backup file from this app.',
  'unsupported-version': 'This backup was made by a newer version of the app. Update the app first.',
  'bad-checksum': 'The backup file is damaged (header checksum mismatch).',
  'corrupt-header': 'The backup file is damaged (invalid header).',
  'kdf-params': 'The backup file has key-derivation settings this app does not accept.',
  truncated: 'The backup file is incomplete (it is shorter than its header says).',
  'trailing-data': 'The backup file is damaged (it has extra bytes after the encrypted data).',
  'wrong-passphrase': 'Wrong passphrase.',
  'corrupt-payload': 'The backup file is damaged or was changed (decryption failed).',
  'invalid-input': 'Invalid backup input.',
};

/** Every failure to read or write a backup. `message` never contains a passphrase or key. */
export class BackupFormatError extends Error {
  readonly code: BackupErrorCode;
  constructor(code: BackupErrorCode, detail?: string, options?: { cause?: unknown }) {
    super(detail ? `${MESSAGES[code]} ${detail}` : MESSAGES[code], options);
    this.name = 'BackupFormatError';
    this.code = code;
  }
}

function inRange(value: number, bounds: { min: number; max: number }): boolean {
  return Number.isInteger(value) && value >= bounds.min && value <= bounds.max;
}

/** Problems with `params` compared to `KDF_BOUNDS`, or an empty list. */
export function kdfParamProblems(params: KdfParams): string[] {
  const problems: string[] = [];
  for (const name of ['memoryKiB', 'iterations', 'parallelism'] as const) {
    const bounds = KDF_BOUNDS[name];
    if (!inRange(params[name], bounds)) {
      problems.push(`${name} must be an integer from ${bounds.min} to ${bounds.max}.`);
    }
  }
  if (problems.length === 0 && params.memoryKiB < 8 * params.parallelism) {
    problems.push('memoryKiB must be at least 8 × parallelism.');
  }
  return problems;
}

export function assertKdfParams(params: KdfParams): void {
  const problems = kdfParamProblems(params);
  if (problems.length > 0) throw new BackupFormatError('kdf-params', problems.join(' '));
}

function isPrintableAscii(text: string): boolean {
  return /^[\x20-\x7e]+$/.test(text);
}

function writeU64(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, Math.floor(value / 2 ** 32));
  view.setUint32(offset + 4, value >>> 0);
}

function readU64(view: DataView, offset: number): number {
  const high = view.getUint32(offset);
  // Above 2^53 a JS number loses precision; no real file gets near that.
  if (high >= 2 ** 21) return Number.POSITIVE_INFINITY;
  return high * 2 ** 32 + view.getUint32(offset + 4);
}

function isU64(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export type HeaderFields = Omit<BackupHeader, 'formatVersion' | 'payloadType'> & {
  payloadType?: number;
};

/**
 * The header bytes before the checksum. `sha256` of this is the last header field.
 * Throws `invalid-input` or `kdf-params` for values a reader would refuse, so the app can
 * never write a file it cannot read back.
 */
export function encodeHeaderBody(fields: HeaderFields): Uint8Array {
  assertKdfParams(fields.kdf);
  const invalid = (detail: string) => new BackupFormatError('invalid-input', detail);
  if (fields.salt.length !== SALT_BYTES) throw invalid(`The salt must be ${SALT_BYTES} bytes.`);
  if (fields.nonce.length !== NONCE_BYTES) throw invalid(`The nonce must be ${NONCE_BYTES} bytes.`);
  if (fields.keyCheck.length !== KEY_CHECK_BYTES) {
    throw invalid(`The key check must be ${KEY_CHECK_BYTES} bytes.`);
  }
  if (!Number.isInteger(fields.schemaVersion) || fields.schemaVersion < 0 || fields.schemaVersion > 0xffffffff) {
    throw invalid('The schema version must fit in 32 bits.');
  }
  if (!isU64(fields.createdAt)) throw invalid('The creation time is not valid.');
  if (!isU64(fields.ciphertextLength) || fields.ciphertextLength < TAG_BYTES) {
    throw invalid('The ciphertext length is not valid.');
  }
  const appVersion = fields.appVersion;
  if (appVersion.length > MAX_APP_VERSION_BYTES || !isPrintableAscii(appVersion)) {
    throw invalid(`The app version must be 1 to ${MAX_APP_VERSION_BYTES} printable ASCII characters.`);
  }

  const bodyLength = OFFSET.appVersion + appVersion.length;
  const body = new Uint8Array(bodyLength);
  const view = new DataView(body.buffer);
  body.set(MAGIC, OFFSET.magic);
  view.setUint16(OFFSET.formatVersion, FORMAT_VERSION);
  view.setUint16(OFFSET.headerLength, bodyLength + CHECKSUM_BYTES);
  view.setUint8(OFFSET.payloadType, fields.payloadType ?? PAYLOAD_SQLCIPHER_DB);
  view.setUint8(OFFSET.kdfId, KDF_ARGON2ID_13);
  view.setUint32(OFFSET.memoryKiB, fields.kdf.memoryKiB);
  view.setUint32(OFFSET.iterations, fields.kdf.iterations);
  view.setUint8(OFFSET.parallelism, fields.kdf.parallelism);
  view.setUint8(OFFSET.saltLength, SALT_BYTES);
  body.set(fields.salt, OFFSET.salt);
  view.setUint8(OFFSET.aeadId, AEAD_AES_256_GCM);
  view.setUint8(OFFSET.nonceLength, NONCE_BYTES);
  view.setUint8(OFFSET.tagLength, TAG_BYTES);
  body.set(fields.nonce, OFFSET.nonce);
  view.setUint32(OFFSET.schemaVersion, fields.schemaVersion);
  writeU64(view, OFFSET.createdAt, fields.createdAt);
  writeU64(view, OFFSET.ciphertextLength, fields.ciphertextLength);
  body.set(fields.keyCheck, OFFSET.keyCheck);
  view.setUint8(OFFSET.appVersionLength, appVersion.length);
  for (let i = 0; i < appVersion.length; i++) body[OFFSET.appVersion + i] = appVersion.charCodeAt(i);
  return body;
}

/** Concatenate byte arrays. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Equal length and content. Not constant-time: nothing here is compared against a secret. */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export type ParsedBackup = {
  header: BackupHeader;
  /** The complete header, checksum included: the GCM additional data. */
  headerBytes: Uint8Array;
  /** Ciphertext followed by the GCM tag. */
  ciphertext: Uint8Array;
};

/**
 * Split a backup file into header and ciphertext and check everything that can be checked
 * without the passphrase, in this order: magic, format version, header length, checksum,
 * field values and KDF bounds, file length. Throws `BackupFormatError`. `sha256` is passed in
 * so this file stays free of device modules.
 */
export async function parseBackup(
  file: Uint8Array,
  sha256: (data: Uint8Array) => Promise<Uint8Array>,
): Promise<ParsedBackup> {
  if (file.length < MAGIC.length || !bytesEqual(file.subarray(0, MAGIC.length), MAGIC)) {
    throw new BackupFormatError('bad-magic');
  }
  if (file.length < OFFSET.headerLength + 2) throw new BackupFormatError('truncated');
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const formatVersion = view.getUint16(OFFSET.formatVersion);
  if (formatVersion !== FORMAT_VERSION) {
    throw new BackupFormatError('unsupported-version', `(format version ${formatVersion})`);
  }

  const headerLength = view.getUint16(OFFSET.headerLength);
  if (headerLength < MIN_HEADER_BYTES || headerLength > MAX_HEADER_BYTES) {
    throw new BackupFormatError('corrupt-header', '(header length)');
  }
  if (file.length < headerLength) throw new BackupFormatError('truncated');
  const headerBytes = file.subarray(0, headerLength);
  const bodyLength = headerLength - CHECKSUM_BYTES;
  const checksum = await sha256(headerBytes.subarray(0, bodyLength));
  if (!bytesEqual(checksum, headerBytes.subarray(bodyLength))) {
    throw new BackupFormatError('bad-checksum');
  }

  // The checksum matches, so from here a bad value was written on purpose or by a bug.
  const corrupt = (field: string) => new BackupFormatError('corrupt-header', `(${field})`);
  const appVersionLength = view.getUint8(OFFSET.appVersionLength);
  if (appVersionLength < 1 || OFFSET.appVersion + appVersionLength !== bodyLength) {
    throw corrupt('app version length');
  }
  let appVersion = '';
  for (let i = 0; i < appVersionLength; i++) {
    appVersion += String.fromCharCode(file[OFFSET.appVersion + i]);
  }
  if (!isPrintableAscii(appVersion)) throw corrupt('app version');

  const payloadType = view.getUint8(OFFSET.payloadType);
  if (payloadType !== PAYLOAD_SQLCIPHER_DB) throw corrupt('payload type');
  if (view.getUint8(OFFSET.kdfId) !== KDF_ARGON2ID_13) throw corrupt('KDF id');
  if (view.getUint8(OFFSET.saltLength) !== SALT_BYTES) throw corrupt('salt length');
  if (view.getUint8(OFFSET.aeadId) !== AEAD_AES_256_GCM) throw corrupt('cipher id');
  if (view.getUint8(OFFSET.nonceLength) !== NONCE_BYTES) throw corrupt('nonce length');
  if (view.getUint8(OFFSET.tagLength) !== TAG_BYTES) throw corrupt('tag length');

  const kdf: KdfParams = {
    memoryKiB: view.getUint32(OFFSET.memoryKiB),
    iterations: view.getUint32(OFFSET.iterations),
    parallelism: view.getUint8(OFFSET.parallelism),
  };
  assertKdfParams(kdf);

  const ciphertextLength = readU64(view, OFFSET.ciphertextLength);
  if (!Number.isSafeInteger(ciphertextLength) || ciphertextLength < TAG_BYTES) {
    throw corrupt('ciphertext length');
  }
  const createdAt = readU64(view, OFFSET.createdAt);
  if (!Number.isSafeInteger(createdAt)) throw corrupt('creation time');

  const actual = file.length - headerLength;
  if (actual < ciphertextLength) throw new BackupFormatError('truncated');
  if (actual > ciphertextLength) throw new BackupFormatError('trailing-data');

  const copy = (offset: number, length: number) => file.slice(offset, offset + length);
  return {
    header: {
      formatVersion,
      payloadType,
      kdf,
      salt: copy(OFFSET.salt, SALT_BYTES),
      nonce: copy(OFFSET.nonce, NONCE_BYTES),
      schemaVersion: view.getUint32(OFFSET.schemaVersion),
      createdAt,
      ciphertextLength,
      keyCheck: copy(OFFSET.keyCheck, KEY_CHECK_BYTES),
      appVersion,
    },
    headerBytes,
    ciphertext: file.subarray(headerLength),
  };
}
