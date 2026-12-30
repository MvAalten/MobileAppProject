/**
 * Web has no encrypted database, so there is nothing to back up. Keeping expo-crypto's AES,
 * the Argon2id module and the folder picker out of the web bundle.
 */
import type { BackupCrypto } from './crypto';

export type { PickedFolder } from './native';

/** False on web: there is no database to export. */
export const isBackupAvailable = false;

const UNAVAILABLE = 'Backups are not available on web.';
const reject = () => Promise.reject(new Error(UNAVAILABLE));

export const deviceCrypto: BackupCrypto = {
  randomBytes: reject,
  argon2id: reject,
  sha256: reject,
  aesGcmEncrypt: reject,
  aesGcmDecrypt: reject,
};

export function appVersion(): string {
  return 'web';
}

export function tempDirectoryPath(): string {
  throw new Error(UNAVAILABLE);
}

export function listTempFiles(): string[] {
  return [];
}

export function readTempFile(_name: string): Promise<Uint8Array> {
  return reject();
}

export function tempFileExists(_name: string): boolean {
  return false;
}

export function deleteTempFile(_name: string): void {}

export function pickFolder(): Promise<null> {
  return reject();
}
