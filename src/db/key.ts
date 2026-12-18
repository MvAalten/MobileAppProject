/** A raw 256-bit SQLCipher key: exactly 64 hex characters, no `x'...'` wrapper. */
export const RAW_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;

export function isRawKey(key: unknown): key is string {
  return typeof key === 'string' && RAW_KEY_PATTERN.test(key);
}

/**
 * Turn a 64-hex-character key into SQLCipher's raw key literal `x'...'`.
 * With this form SQLCipher uses the bytes directly as the AES key and skips
 * PBKDF2, so opening the database costs no key derivation.
 * Throws for anything else; the message never contains the key.
 */
export function toSqlCipherRawKey(key: unknown): string {
  if (!isRawKey(key)) {
    throw new Error('Database key must be 64 hexadecimal characters (a raw 256-bit key).');
  }
  return `x'${key}'`;
}
