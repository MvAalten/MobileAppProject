/**
 * Web has no encrypted database and no Keystore. Keeping op-sqlite and expo-secure-store
 * out of the web bundle also keeps op-sqlite's optional WebAssembly backend out.
 */
import type { DatabaseFiles, NativeConnection } from './native';

export type { DatabaseFiles, NativeConnection, NativeTransaction, Row, SqlParams } from './native';

/** False on web: there is no encrypted database here. */
export const isDatabaseAvailable = false;

const UNAVAILABLE = 'The encrypted database is not available on web.';

export function openNativeConnection(_name: string, _encryptionKey: string): NativeConnection {
  throw new Error(UNAVAILABLE);
}

export function databaseFileExists(_name: string): boolean {
  return false;
}

function unavailable(): never {
  throw new Error(UNAVAILABLE);
}

export const databaseFiles: DatabaseFiles = {
  databaseSize: () => 0,
  copyDatabase: () => Promise.reject(new Error(UNAVAILABLE)),
  path: unavailable,
  exists: () => false,
  size: () => 0,
  move: () => Promise.reject(new Error(UNAVAILABLE)),
  remove: unavailable,
};

export function readSecret(_name: string): Promise<string | null> {
  return Promise.reject(new Error(UNAVAILABLE));
}

export function writeSecret(_name: string, _value: string): Promise<void> {
  return Promise.reject(new Error(UNAVAILABLE));
}

/** Same name as in `native.ts` (the parity test checks the exports). Web has no backup folder. */
export const BACKUP_FOLDER_NAME = 'db-backups';

export function deleteSecret(_name: string): Promise<void> {
  return Promise.reject(new Error(UNAVAILABLE));
}

export function removeDatabaseFiles(_name: string): void {
  unavailable();
}

export function secureRandomBytes(_count: number): Promise<Uint8Array> {
  return Promise.reject(new Error(UNAVAILABLE));
}
