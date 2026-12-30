/**
 * Device side of the backup export, kept in `src/platform/` (ESLint bans the device modules
 * below everywhere else). `src/backup/native.ts` re-exports this file, so tests mock
 * `@/backup/native`. It covers:
 *
 * - AES-256-GCM, SHA-256 and random bytes from `expo-crypto` (MIT; Android: javax.crypto
 *   `AES/GCM/NoPadding`, `MessageDigest`, `SecureRandom`);
 * - Argon2id from the local module `modules/backup-argon2` (vendored reference C code);
 * - temp files in the app's private cache folder and the system folder picker (Storage Access
 *   Framework) from `expo-file-system` (MIT);
 * - the app version from `expo-constants`.
 */
import Constants from 'expo-constants';
import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  CryptoDigestAlgorithm,
  digest,
  getRandomBytesAsync,
} from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import { argon2idAsync } from '../../modules/backup-argon2';
import type { BackupCrypto } from '../backup/crypto';
import { TAG_BYTES } from '../backup/format';

/** True on Android (and later iOS); `native.web.ts` exports false. */
export const isBackupAvailable = true;

export const deviceCrypto: BackupCrypto = {
  randomBytes: (count) => getRandomBytesAsync(count),
  argon2id: (password, salt, params) => argon2idAsync(password, salt, params),
  // The copy gives `digest` the ArrayBuffer-backed view its type asks for.
  sha256: async (data) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(data))),
  async aesGcmEncrypt(key, nonce, plaintext, additionalData) {
    const aesKey = await AESEncryptionKey.import(key);
    const sealed = await aesEncryptAsync(plaintext, aesKey, {
      nonce: { bytes: nonce },
      tagLength: TAG_BYTES,
      additionalData,
    });
    return sealed.ciphertext({ includeTag: true });
  },
  async aesGcmDecrypt(key, nonce, ciphertextWithTag, additionalData) {
    const aesKey = await AESEncryptionKey.import(key);
    const sealed = AESSealedData.fromParts(nonce, ciphertextWithTag, TAG_BYTES);
    return aesDecryptAsync(sealed, aesKey, { additionalData });
  },
};

/** The app version from app.json, for example "1.0.0". */
export function appVersion(): string {
  return Constants.expoConfig?.version ?? 'unknown';
}

function plainPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, '')).replace(/\/+$/, '');
}

/** The app's private cache folder as a plain path (no `file://`), for SQLite's ATTACH. */
export function tempDirectoryPath(): string {
  return plainPath(Paths.cache.uri);
}

/** Names of the files directly in the cache folder. */
export function listTempFiles(): string[] {
  return Paths.cache
    .list()
    .filter((entry) => entry instanceof File)
    .map((entry) => entry.name);
}

function cacheFile(name: string): File {
  return new File(Paths.cache, name);
}

export function readTempFile(name: string): Promise<Uint8Array> {
  return cacheFile(name).bytes();
}

export function tempFileExists(name: string): boolean {
  return cacheFile(name).exists;
}

/** Delete a file in the cache folder; nothing happens if it is not there. */
export function deleteTempFile(name: string): void {
  const file = cacheFile(name);
  if (file.exists) file.delete();
}

/** A folder the user picked; the app may create files in it. */
export type PickedFolder = {
  name: string;
  /** Create `fileName` (the provider may rename it, for example "x (1).fbak") and write it. */
  writeNewFile(fileName: string, bytes: Uint8Array): Promise<{ name: string; uri: string }>;
};

/** The system folder picker. Resolves null when the user backs out of it. */
export async function pickFolder(): Promise<PickedFolder | null> {
  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch (error) {
    if ((error as { code?: string })?.code === 'ERR_PICKER_CANCELLED') return null;
    throw error;
  }
  return {
    name: directory.name,
    async writeNewFile(fileName, bytes) {
      const file = directory.createFile(fileName, 'application/octet-stream');
      try {
        await file.write(bytes);
      } catch (error) {
        try {
          // Do not leave a half-written backup behind.
          file.delete();
        } catch {
          // The provider may refuse; the write error is the one to report.
        }
        throw error;
      }
      return { name: file.name, uri: file.uri };
    },
  };
}
