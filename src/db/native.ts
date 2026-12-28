/**
 * Everything in `src/db` that needs a device: op-sqlite (built with SQLCipher, see the
 * "op-sqlite" block in package.json), the Keystore-backed secret store (through the
 * platform interface, `@/platform`), the native random number generator and a file-exists
 * check. The rest of `src/db` reaches the device only through this file, so Jest can
 * replace it all with `jest.mock('@/db/native')`.
 */
import { ANDROID_DATABASE_PATH, IOS_LIBRARY_PATH, open } from '@op-engineering/op-sqlite';
import { getRandomBytesAsync } from 'expo-crypto';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { createSecretStore } from '@/platform/secret-store.device';

export type Row = Record<string, unknown>;

/** True on Android and iOS; `native.web.ts` exports false. */
export const isDatabaseAvailable = true;

/** The part of an op-sqlite connection the app uses. */
export type NativeConnection = {
  execute(sql: string, params?: (string | number | null)[]): Promise<{ rows: Row[] }>;
  close(): void;
};

/**
 * op-sqlite connections that were closed in this run. They stay reachable until the process
 * ends, on purpose. op-sqlite 19.0.8's `close()` joins the connection's worker thread, but
 * the `WorkerThread` object lives on, shared with the database object and with every
 * promise executor that `execute()` created. When Hermes later frees the last of those, on
 * one of its own background threads, `~WorkerThread` calls `shutdown()`, which checks the
 * current thread id against the id of the (already joined) worker *before* it checks
 * whether it already shut down. A new thread can get the dead worker's recycled id, and
 * then `shutdown()` throws inside a destructor and the app aborts (SIGABRT). While this
 * array holds the database object, its `WorkerThread` is never destroyed, so that check
 * never runs. Leaks one OPDatabase plus one joined WorkerThread object (no OS thread, no
 * file handle) per closed connection; the app closes one only when opening fails.
 * See docs/decisions.md, "Fix: release crash on startup".
 */
const closedConnections: unknown[] = [];

/**
 * Open (or create) `name` in op-sqlite's default folder, which on Android is the app's
 * private `databases/` directory. `encryptionKey` goes to SQLCipher's `sqlite3_key_v2`.
 */
export function openNativeConnection(name: string, encryptionKey: string): NativeConnection {
  const db = open({ name, encryptionKey });
  return {
    execute: async (sql, params) => {
      const result = await db.execute(sql, params);
      return { rows: result.rows as Row[] };
    },
    close: () => {
      // Keep it reachable first, so it stays referenced even if close() throws.
      closedConnections.push(db);
      db.close();
    },
  };
}

/**
 * True if `name`, or its `-wal`, `-shm` or `-journal` file, exists in op-sqlite's default folder
 * (Android: `databases/`, iOS: `Library/`). Never creates anything.
 */
export function databaseFileExists(name: string): boolean {
  const folder = Platform.OS === 'ios' ? IOS_LIBRARY_PATH : ANDROID_DATABASE_PATH;
  if (typeof folder !== 'string' || folder === '') {
    throw new Error('The database folder is unknown.');
  }
  const base = `file://${folder.endsWith('/') ? folder : `${folder}/`}`;
  return [name, `${name}-wal`, `${name}-shm`, `${name}-journal`].some((file) => new File(base, file).exists);
}

/**
 * The secret store for the database key (`src/platform/secret-store.device.ts`), service
 * `fitness-db`. Android: the value is AES-256-GCM encrypted with a key that never leaves
 * the Android Keystore, alias `AES/GCM/NoPadding:fitness-db:keystoreUnauthenticated`, and
 * the ciphertext is kept in `shared_prefs/SecureStore.xml`. No user authentication (no
 * biometric gate). iOS: a Keychain item that is only readable on this device while it is
 * unlocked. Changing the service name would make the existing key unreadable.
 */
const databaseSecrets = createSecretStore({ service: 'fitness-db' });

/** Read a secret, or null if there is none (or it can no longer be decrypted). */
export function readSecret(name: string): Promise<string | null> {
  return databaseSecrets.getItem(name);
}

/** Store a secret, replacing any value under the same name. */
export function writeSecret(name: string, value: string): Promise<void> {
  return databaseSecrets.setItem(name, value);
}

/**
 * `count` bytes from the platform CSPRNG (Android: java.security.SecureRandom).
 * The async variant never falls back to Math.random, unlike `getRandomBytes` in dev.
 */
export function secureRandomBytes(count: number): Promise<Uint8Array> {
  return getRandomBytesAsync(count);
}
