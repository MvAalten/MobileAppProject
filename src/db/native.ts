/**
 * Everything in `src/db` that needs a device: op-sqlite (built with SQLCipher, see the
 * "op-sqlite" block in package.json), the Keystore-backed secret store (through the
 * platform interface, `@/platform`), the native random number generator and a file-exists
 * check. The rest of `src/db` reaches the device only through this file, so Jest can
 * replace it all with `jest.mock('@/db/native')`.
 */
import { ANDROID_DATABASE_PATH, IOS_LIBRARY_PATH, open } from '@op-engineering/op-sqlite';
import { getRandomBytesAsync } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { createSecretStore } from '@/platform/secret-store.device';

export type Row = Record<string, unknown>;

/** True on Android and iOS; `native.web.ts` exports false. */
export const isDatabaseAvailable = true;

export type SqlParams = (string | number | null)[];

/** What a migration (or any code inside `NativeConnection.transaction`) can run. */
export type NativeTransaction = {
  execute(sql: string, params?: SqlParams): Promise<{ rows: Row[] }>;
};

/** The part of an op-sqlite connection the app uses. */
export type NativeConnection = {
  execute(sql: string, params?: SqlParams): Promise<{ rows: Row[] }>;
  /**
   * op-sqlite's `transaction`: BEGIN, then `fn`, then COMMIT; ROLLBACK and rethrow if `fn`
   * (or the COMMIT) throws. op-sqlite queues it behind any other transaction or batch on
   * this connection.
   */
  transaction(fn: (tx: NativeTransaction) => Promise<void>): Promise<void>;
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
    transaction: (fn) =>
      db.transaction(async (tx) => {
        await fn({
          execute: async (sql, params) => {
            const result = await tx.execute(sql, params);
            return { rows: result.rows as Row[] };
          },
        });
      }),
    close: () => {
      // Keep it reachable first, so it stays referenced even if close() throws.
      closedConnections.push(db);
      db.close();
    },
  };
}

/** op-sqlite's default folder (Android: `databases/`, iOS: `Library/`), ending in `/`. */
function databaseFolder(): string {
  const folder = Platform.OS === 'ios' ? IOS_LIBRARY_PATH : ANDROID_DATABASE_PATH;
  if (typeof folder !== 'string' || folder === '') {
    throw new Error('The database folder is unknown.');
  }
  return folder.endsWith('/') ? folder : `${folder}/`;
}

function databaseFile(name: string): File {
  return new File(`file://${databaseFolder()}`, name);
}

/**
 * True if `name`, or its `-wal`, `-shm` or `-journal` file, exists in op-sqlite's default folder
 * (Android: `databases/`, iOS: `Library/`). Never creates anything.
 */
export function databaseFileExists(name: string): boolean {
  const base = `file://${databaseFolder()}`;
  return [name, `${name}-wal`, `${name}-shm`, `${name}-journal`].some((file) => new File(base, file).exists);
}

/** Folder for the pre-migration backups, inside the app's private files folder. */
export const BACKUP_FOLDER_NAME = 'db-backups';

/**
 * The backup folder (Android: `files/db-backups/`), created if needed.
 *
 * Not op-sqlite's `databases/` folder: expo-file-system only grants write access under the
 * app's `files/` and `cache/` folders. Anywhere else it falls back to `File.canWrite()`, which
 * is false for a file that does not exist yet, so a copy into `databases/` is refused
 * (`FilePermissionService` in expo-modules-core). Seen on the emulator.
 */
function backupFolder(): Directory {
  const folder = new Directory(Paths.document, BACKUP_FOLDER_NAME);
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  return folder;
}

function backupFile(name: string): File {
  return new File(backupFolder(), name);
}

/**
 * Delete every database file the app wrote: `name` with its `-wal`, `-shm` and `-journal` files
 * in op-sqlite's folder, and the whole backup folder (`files/db-backups/`, the pre-migration
 * copies and their `.tmp` files). Missing files are skipped. Throws on the first deletion that
 * fails. Only the full wipe calls this (`src/wipe`), and it runs before the key is removed.
 */
export function removeDatabaseFiles(name: string): void {
  const base = `file://${databaseFolder()}`;
  for (const file of [name, `${name}-wal`, `${name}-shm`, `${name}-journal`]) {
    const entry = new File(base, file);
    if (entry.exists) entry.delete();
  }
  const backups = new Directory(Paths.document, BACKUP_FOLDER_NAME);
  if (backups.exists) backups.delete();
}

/** `file:///a/b%20c/x` -> `/a/b c/x`, for SQL such as ATTACH. */
function toPlainPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, ''));
}

/**
 * File operations for the pre-migration backup. `migrate` uses them; tests pass an in-memory
 * fake. Nothing here opens a database. `databaseSize` and `copyDatabase` read the live
 * database in op-sqlite's folder; every other method works on a file in the backup folder.
 */
export type DatabaseFiles = {
  /** Size in bytes of the database file `databaseName`, 0 if it does not exist. */
  databaseSize(databaseName: string): number;
  /** Byte copy of the database file `databaseName` to a new backup file `to`; fails if `to` exists. */
  copyDatabase(databaseName: string, to: string): Promise<void>;
  /** Absolute file-system path (no `file://`) of a backup file, for ATTACH. */
  path(name: string): string;
  exists(name: string): boolean;
  /** Size in bytes, 0 if the file does not exist. */
  size(name: string): number;
  /** Rename backup `from` to `to`, replacing `to`. */
  move(from: string, to: string): Promise<void>;
  /** Delete backup file `name` if it exists. */
  remove(name: string): void;
};

/**
 * expo-file-system on Android copies with `java.nio.file.Files.copy` on an IO thread and
 * moves with `File.renameTo` (atomic within one folder). See docs/decisions.md, "Ticket:
 * migration system", for why copying `fitness.db` while it is open is safe here.
 */
export const databaseFiles: DatabaseFiles = {
  databaseSize: (databaseName) => {
    const file = databaseFile(databaseName);
    return file.exists ? file.size : 0;
  },
  copyDatabase: (databaseName, to) =>
    databaseFile(databaseName).copy(backupFile(to), { overwrite: false }),
  path: (name) => toPlainPath(backupFile(name).uri),
  exists: (name) => backupFile(name).exists,
  size: (name) => {
    const file = backupFile(name);
    return file.exists ? file.size : 0;
  },
  move: (from, to) => backupFile(from).move(backupFile(to), { overwrite: true }),
  remove: (name) => {
    const file = backupFile(name);
    if (file.exists) file.delete();
  },
};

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

/** Remove a secret from the database store. Resolves when there was none. */
export function deleteSecret(name: string): Promise<void> {
  return databaseSecrets.deleteItem(name);
}

/**
 * `count` bytes from the platform CSPRNG (Android: java.security.SecureRandom).
 * The async variant never falls back to Math.random, unlike `getRandomBytes` in dev.
 */
export function secureRandomBytes(count: number): Promise<Uint8Array> {
  return getRandomBytesAsync(count);
}
