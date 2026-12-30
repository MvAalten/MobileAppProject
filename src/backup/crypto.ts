/**
 * Seal and open a backup file (format in `format.ts` and docs/backup-format.md). The
 * primitives come in through `BackupCrypto`: `native.ts` uses the device (expo-crypto and the
 * local Argon2id module), the tests use Node's crypto. The passphrase is independent of the
 * device's database key, so a backup can be opened on another phone.
 */
import {
  bytesEqual,
  BackupFormatError,
  concatBytes,
  DEFAULT_KDF_PARAMS,
  encodeHeaderBody,
  KDF_OUTPUT_BYTES,
  KEY_BYTES,
  NONCE_BYTES,
  parseBackup,
  SALT_BYTES,
  TAG_BYTES,
  type BackupHeader,
  type KdfParams,
} from './format';

export type BackupCrypto = {
  /** Bytes from a CSPRNG. */
  randomBytes(count: number): Promise<Uint8Array>;
  /** Argon2id v1.3, raw output of `hashLength` bytes. */
  argon2id(
    password: Uint8Array,
    salt: Uint8Array,
    params: KdfParams & { hashLength: number },
  ): Promise<Uint8Array>;
  sha256(data: Uint8Array): Promise<Uint8Array>;
  /** AES-256-GCM with a 16-byte tag. Returns ciphertext || tag. */
  aesGcmEncrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    plaintext: Uint8Array,
    additionalData: Uint8Array,
  ): Promise<Uint8Array>;
  /** Inverse of `aesGcmEncrypt`. Rejects (with any error) when the tag does not verify. */
  aesGcmDecrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    ciphertextWithTag: Uint8Array,
    additionalData: Uint8Array,
  ): Promise<Uint8Array>;
};

/**
 * The passphrase as Argon2 input: Unicode NFC, then UTF-8. NFC makes "é" typed as one
 * character or as "e" plus an accent give the same key on every keyboard and platform.
 */
export function passphraseBytes(passphrase: string): Uint8Array {
  return new TextEncoder().encode(passphrase.normalize('NFC'));
}

async function deriveKey(
  crypto: BackupCrypto,
  passphrase: string,
  salt: Uint8Array,
  kdf: KdfParams,
): Promise<{ key: Uint8Array; keyCheck: Uint8Array }> {
  const password = passphraseBytes(passphrase);
  try {
    const output = await crypto.argon2id(password, salt, { ...kdf, hashLength: KDF_OUTPUT_BYTES });
    if (!(output instanceof Uint8Array) || output.length !== KDF_OUTPUT_BYTES) {
      throw new Error('Argon2id returned the wrong number of bytes.');
    }
    return { key: output.slice(0, KEY_BYTES), keyCheck: output.slice(KEY_BYTES) };
  } finally {
    password.fill(0);
  }
}

async function randomBytes(crypto: BackupCrypto, count: number): Promise<Uint8Array> {
  const bytes = await crypto.randomBytes(count);
  if (!(bytes instanceof Uint8Array) || bytes.length !== count) {
    throw new Error('The random number generator returned the wrong number of bytes.');
  }
  return bytes;
}

export type EncryptOptions = {
  schemaVersion: number;
  appVersion: string;
  /** Defaults to now. */
  createdAt?: number;
  /** Defaults to `DEFAULT_KDF_PARAMS`. Must be inside `KDF_BOUNDS`. */
  kdf?: KdfParams;
  /** Called after the KDF, with how long it took in milliseconds. */
  onKdfDone?: (milliseconds: number) => void;
};

/**
 * Encrypt `payload` (the payload-type-1 bytes: inner database key, then the database file)
 * into a complete backup file. A fresh random salt and nonce are used every time.
 */
export async function encryptBackup(
  crypto: BackupCrypto,
  payload: Uint8Array,
  passphrase: string,
  options: EncryptOptions,
): Promise<Uint8Array> {
  const kdf = options.kdf ?? { ...DEFAULT_KDF_PARAMS };
  const createdAt = options.createdAt ?? Date.now();
  // Validate everything (KDF bounds included) before the slow KDF runs.
  encodeHeaderBody({
    kdf,
    salt: new Uint8Array(SALT_BYTES),
    nonce: new Uint8Array(NONCE_BYTES),
    keyCheck: new Uint8Array(16),
    schemaVersion: options.schemaVersion,
    createdAt,
    ciphertextLength: payload.length + TAG_BYTES,
    appVersion: options.appVersion,
  });

  const salt = await randomBytes(crypto, SALT_BYTES);
  const nonce = await randomBytes(crypto, NONCE_BYTES);
  const started = Date.now();
  const { key, keyCheck } = await deriveKey(crypto, passphrase, salt, kdf);
  options.onKdfDone?.(Date.now() - started);
  try {
    const body = encodeHeaderBody({
      kdf,
      salt,
      nonce,
      keyCheck,
      schemaVersion: options.schemaVersion,
      createdAt,
      ciphertextLength: payload.length + TAG_BYTES,
      appVersion: options.appVersion,
    });
    const header = concatBytes(body, await crypto.sha256(body));
    const ciphertext = await crypto.aesGcmEncrypt(key, nonce, payload, header);
    if (ciphertext.length !== payload.length + TAG_BYTES) {
      throw new Error('AES-GCM returned the wrong number of bytes.');
    }
    return concatBytes(header, ciphertext);
  } finally {
    key.fill(0);
  }
}

export type DecryptedBackup = { header: BackupHeader; payload: Uint8Array };

/**
 * Check and decrypt a backup file. Everything that needs no passphrase is checked first (see
 * `parseBackup`), so a damaged or foreign file is refused before the slow KDF runs. Then the key
 * check tells a wrong passphrase apart from a damaged file, and GCM verifies the header and the
 * ciphertext together. Throws `BackupFormatError`.
 */
export async function decryptBackup(
  crypto: BackupCrypto,
  file: Uint8Array,
  passphrase: string,
): Promise<DecryptedBackup> {
  const { header, headerBytes, ciphertext } = await parseBackup(file, (data) => crypto.sha256(data));
  const { key, keyCheck } = await deriveKey(crypto, passphrase, header.salt, header.kdf);
  try {
    if (!bytesEqual(keyCheck, header.keyCheck)) throw new BackupFormatError('wrong-passphrase');
    let payload: Uint8Array;
    try {
      payload = await crypto.aesGcmDecrypt(key, header.nonce, ciphertext, headerBytes);
    } catch (error) {
      throw new BackupFormatError('corrupt-payload', undefined, { cause: error });
    }
    return { header, payload };
  } finally {
    key.fill(0);
  }
}
