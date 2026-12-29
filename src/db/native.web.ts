/**
 * Web has no encrypted database and no Keystore. Keeping op-sqlite and expo-secure-store
 * out of the web bundle also keeps op-sqlite's optional WebAssembly backend out.
 */
import type { NativeConnection } from './native';

export type { NativeConnection, Row } from './native';

/** False on web: there is no encrypted database here. */
export const isDatabaseAvailable = false;

const UNAVAILABLE = 'The encrypted database is not available on web.';

export function openNativeConnection(_name: string, _encryptionKey: string): NativeConnection {
  throw new Error(UNAVAILABLE);
}

export function databaseFileExists(_name: string): boolean {
  return false;
}

export function readSecret(_name: string): Promise<string | null> {
  return Promise.reject(new Error(UNAVAILABLE));
}

export function writeSecret(_name: string, _value: string): Promise<void> {
  return Promise.reject(new Error(UNAVAILABLE));
}

export function secureRandomBytes(_count: number): Promise<Uint8Array> {
  return Promise.reject(new Error(UNAVAILABLE));
}
