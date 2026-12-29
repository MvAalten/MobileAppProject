/**
 * Web has no encrypted database. Keeping op-sqlite out of the web bundle also keeps its
 * optional WebAssembly backend out.
 */
import type { NativeConnection } from './native';

export type { NativeConnection, Row } from './native';

/** False on web: there is no encrypted database here. */
export const isDatabaseAvailable = false;

export function openNativeConnection(_name: string, _encryptionKey: string): NativeConnection {
  throw new Error('The encrypted database is not available on web.');
}
