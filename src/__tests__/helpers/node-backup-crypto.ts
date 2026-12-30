/**
 * `BackupCrypto` on Node's crypto, for tests: Argon2id from `crypto.argon2Sync` (OpenSSL), so
 * the app's format code is checked against an Argon2 implementation other than the vendored C
 * code the phone uses. AES-256-GCM and SHA-256 are standard too.
 */
import * as nodeCrypto from 'node:crypto';

import type { BackupCrypto } from '@/backup/crypto';

export const nodeBackupCrypto: BackupCrypto = {
  randomBytes: async (count) => new Uint8Array(nodeCrypto.randomBytes(count)),
  argon2id: async (password, salt, params) =>
    new Uint8Array(
      nodeCrypto.argon2Sync('argon2id', {
        message: Buffer.from(password),
        nonce: Buffer.from(salt),
        parallelism: params.parallelism,
        tagLength: params.hashLength,
        memory: params.memoryKiB,
        passes: params.iterations,
      }),
    ),
  sha256: async (data) => new Uint8Array(nodeCrypto.createHash('sha256').update(data).digest()),
  async aesGcmEncrypt(key, nonce, plaintext, additionalData) {
    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    cipher.setAAD(additionalData);
    return new Uint8Array(Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]));
  },
  async aesGcmDecrypt(key, nonce, ciphertextWithTag, additionalData) {
    const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);
    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    decipher.setAAD(additionalData);
    decipher.setAuthTag(tag);
    return new Uint8Array(
      Buffer.concat([decipher.update(ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16)), decipher.final()]),
    );
  },
};

/** The smallest KDF settings a reader accepts: keeps the tests fast. */
export const FAST_KDF = { memoryKiB: 19 * 1024, iterations: 1, parallelism: 1 };
