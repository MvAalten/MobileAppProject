/**
 * A consistent copy of `fitness.db` for the backup, made on the app's one shared connection
 * (docs/decisions.md, "Fix: release crash": no second op-sqlite object is ever opened).
 *
 * No plaintext reaches the disk:
 * 1. ATTACH a new file in the app's private cache folder, encrypted by SQLCipher with a fresh
 *    random 256-bit key (raw key, so no PBKDF2).
 * 2. `sqlcipher_export` copies schema and data into it; then copy `user_version`.
 * 3. DETACH, read the (encrypted) file into memory, delete it and its journal files.
 * The payload is the random key followed by the file. SQLite's own temp files stay in memory
 * (op-sqlite builds SQLCipher with SQLITE_TEMP_STORE=3).
 */
import { concatBytes } from './format';

/** The part of the shared connection this needs (see `src/db/native.ts`). */
export type SnapshotConnection = {
  execute(sql: string, params?: (string | number | null)[]): Promise<{ rows: Record<string, unknown>[] }>;
};

export type SnapshotDeps = {
  /** The app's shared connection (`getDatabase()`). */
  connection(): Promise<SnapshotConnection>;
  randomBytes(count: number): Promise<Uint8Array>;
  /** Plain path of the private cache folder. */
  tempDirectoryPath(): string;
  listTempFiles(): string[];
  readTempFile(name: string): Promise<Uint8Array>;
  deleteTempFile(name: string): void;
};

export const SNAPSHOT_FILE_PREFIX = 'backup-export-';
export const SNAPSHOT_ALIAS = 'backup_export';
export const INNER_KEY_BYTES = 32;
/** SQLCipher 4's default page size, so the file is a whole number of pages. */
const PAGE_BYTES = 4096;
const SQLITE_HEADER = 'SQLite format 3\u0000';

/** The temp database and the journal files SQLite may create next to it. */
export function snapshotFileNames(name: string): string[] {
  return [name, `${name}-journal`, `${name}-wal`, `${name}-shm`];
}

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * Delete snapshot files left by an export that was killed halfway. They are encrypted with a
 * key that only lived in memory, so they are unreadable, but they take space.
 */
export function deleteLeftoverSnapshots(deps: SnapshotDeps): string[] {
  const leftovers = deps.listTempFiles().filter((name) => name.startsWith(SNAPSHOT_FILE_PREFIX));
  for (const name of leftovers) deps.deleteTempFile(name);
  return leftovers;
}

export type Snapshot = {
  /** Payload type 1: inner raw key (32 bytes), then the SQLCipher database file. */
  payload: Uint8Array;
  /** `PRAGMA user_version` of `fitness.db`. */
  schemaVersion: number;
};

export async function snapshotDatabase(deps: SnapshotDeps): Promise<Snapshot> {
  const connection = await deps.connection();
  deleteLeftoverSnapshots(deps);

  const versionRows = await connection.execute('PRAGMA main.user_version');
  const schemaVersion = versionRows.rows[0]?.user_version;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 0) {
    throw new Error('Could not read the database schema version.');
  }

  const innerKey = await deps.randomBytes(INNER_KEY_BYTES);
  const nameBytes = await deps.randomBytes(8);
  if (innerKey.length !== INNER_KEY_BYTES || nameBytes.length !== 8) {
    throw new Error('The random number generator returned the wrong number of bytes.');
  }
  const name = `${SNAPSHOT_FILE_PREFIX}${toHex(nameBytes)}.db`;
  const path = `${deps.tempDirectoryPath()}/${name}`;

  let attached = false;
  try {
    await connection.execute(`ATTACH DATABASE ? AS ${SNAPSHOT_ALIAS} KEY ?`, [
      path,
      `x'${toHex(innerKey)}'`,
    ]);
    attached = true;
    await connection.execute(`SELECT sqlcipher_export('${SNAPSHOT_ALIAS}')`);
    await connection.execute(`PRAGMA ${SNAPSHOT_ALIAS}.user_version = ${schemaVersion}`);
    await connection.execute(`DETACH DATABASE ${SNAPSHOT_ALIAS}`);
    attached = false;

    const file = await deps.readTempFile(name);
    if (file.length === 0 || file.length % PAGE_BYTES !== 0) {
      throw new Error('The database copy has an unexpected size.');
    }
    // Belt and braces: a plaintext copy would start with the SQLite header.
    if (String.fromCharCode(...file.subarray(0, 16)) === SQLITE_HEADER) {
      throw new Error('The database copy is not encrypted.');
    }
    return { payload: concatBytes(innerKey, file), schemaVersion };
  } finally {
    if (attached) {
      try {
        await connection.execute(`DETACH DATABASE ${SNAPSHOT_ALIAS}`);
      } catch {
        // The original error matters more; the file is deleted below either way.
      }
    }
    for (const file of snapshotFileNames(name)) {
      try {
        deps.deleteTempFile(file);
      } catch {
        // Keep deleting the others; leftovers are removed on the next export.
      }
    }
    innerKey.fill(0);
  }
}
