/**
 * Schema migrations, run by `openDatabase` on the app's one connection after its encryption
 * checks. The schema version is SQLite's `PRAGMA user_version` (0 for a new file).
 *
 * - A version newer than the app knows is refused (`DatabaseTooNewError`); nothing is
 *   written and nothing is ever downgraded.
 * - If migrations are pending, the encrypted file is first copied to
 *   `<name>.pre-v<target>.bak` in the app-private backup folder (Android: `files/db-backups/`,
 *   see `native.ts`): WAL checkpoint (TRUNCATE), byte
 *   copy to a `.tmp` file, size check, ATTACH with the main key to prove it is readable and
 *   encrypted with the same key, then an atomic rename.
 * - Each migration runs in its own transaction together with `PRAGMA user_version = N`, so a
 *   version is either fully applied or not at all. On failure: rollback, stop, keep the
 *   backup, throw `DatabaseMigrationError`.
 * - After success only the newest backup is kept; older `pre-v*.bak` files are deleted.
 *
 * Opens no second database object: the backup check uses ATTACH on the same connection.
 * See docs/decisions.md, "Ticket: migration system".
 */
import { DatabaseMigrationError, DatabaseTooNewError } from './errors';
import { MIGRATIONS, type Migration } from './migrations';
import { databaseFiles, type DatabaseFiles, type NativeConnection } from './native';

export type MigrateOptions = {
  migrations?: readonly Migration[];
  files?: DatabaseFiles;
};

export type MigrateResult = {
  /** `user_version` before migrating. */
  fromVersion: number;
  /** `user_version` now: the newest version the app knows. */
  schemaVersion: number;
  /** Versions applied in this call, in order. Empty if nothing was pending. */
  applied: number[];
  /** Backup file name made (or kept) for this call, or null if nothing was pending. */
  backup: string | null;
};

/** Schema name the backup is attached under while it is checked. */
const BACKUP_SCHEMA = 'migration_backup';

/** `fitness.db.pre-v3.bak`: the file as it was before migrating to schema v3. */
export function backupFileName(databaseName: string, targetVersion: number): string {
  return `${databaseName}.pre-v${targetVersion}.bak`;
}

/**
 * Throws DatabaseMigrationError unless versions are 1, 2, 3, … in order, with no gaps or
 * duplicates, and every migration has a name and an `up` function. A broken list is a bug,
 * so this runs before anything is read or written.
 */
export function validateMigrations(migrations: readonly Migration[]): void {
  const names = new Set<string>();
  migrations.forEach((migration, index) => {
    const expected = index + 1;
    if (migration.version !== expected) {
      throw new DatabaseMigrationError(
        `The migration list is invalid: entry ${index} has version ${String(migration.version)}, expected ${expected}.`,
      );
    }
    if (typeof migration.name !== 'string' || !/^[a-z0-9_]+$/.test(migration.name)) {
      throw new DatabaseMigrationError(
        `The migration list is invalid: migration ${expected} needs a snake_case name.`,
      );
    }
    if (names.has(migration.name)) {
      throw new DatabaseMigrationError(
        `The migration list is invalid: the name ${migration.name} is used twice.`,
      );
    }
    names.add(migration.name);
    if (typeof migration.up !== 'function') {
      throw new DatabaseMigrationError(
        `The migration list is invalid: migration ${expected} has no up function.`,
      );
    }
  });
}

async function readUserVersion(
  connection: Pick<NativeConnection, 'execute'>,
  schema = 'main',
): Promise<number> {
  const result = await connection.execute(`PRAGMA ${schema}.user_version`);
  const version = result.rows[0]?.user_version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new Error(`PRAGMA ${schema}.user_version returned ${String(version)}.`);
  }
  return version;
}

/**
 * Attach `fileName` on `connection` without a KEY clause, so SQLCipher uses the main
 * database's key (sqlite3.c, attachFunc: "No key specified ... use the key from the main
 * database"). A plaintext file, a file with another key, or a damaged file fails the
 * `sqlite_master` read. Returns the backup's `user_version`. Always detaches.
 */
async function readBackupVersion(
  connection: NativeConnection,
  files: DatabaseFiles,
  fileName: string,
): Promise<number> {
  await connection.execute(`ATTACH DATABASE ? AS ${BACKUP_SCHEMA}`, [files.path(fileName)]);
  let version: number;
  try {
    await connection.execute(`SELECT count(*) AS count FROM ${BACKUP_SCHEMA}.sqlite_master`);
    version = await readUserVersion(connection, BACKUP_SCHEMA);
  } finally {
    await connection.execute(`DETACH DATABASE ${BACKUP_SCHEMA}`);
    // The backup is a WAL-mode file; reading it may create -wal/-shm next to it, which
    // SQLite normally removes on detach. Remove any leftovers so they never pile up.
    files.remove(`${fileName}-wal`);
    files.remove(`${fileName}-shm`);
  }
  return version;
}

function removeQuietly(files: DatabaseFiles, ...names: string[]): void {
  for (const name of names) {
    try {
      files.remove(name);
    } catch {
      // Best effort: a leftover file is harmless and is retried next time.
    }
  }
}

/**
 * Make sure a verified copy of the database as it is now exists before anything changes.
 * Returns the backup file name.
 */
async function backUp(
  connection: NativeConnection,
  files: DatabaseFiles,
  databaseName: string,
  currentVersion: number,
  targetVersion: number,
): Promise<string> {
  const backup = backupFileName(databaseName, targetVersion);

  // A backup for this same target only exists if an earlier attempt failed. No app data can
  // have been written since (the database is not handed out until migrations succeed), so
  // the older copy is kept: it is the state before *any* of these migrations ran.
  if (files.exists(backup)) {
    try {
      const version = await readBackupVersion(connection, files, backup);
      if (version <= currentVersion) return backup;
    } catch {
      // Unreadable: replace it with a fresh copy below.
    }
  }

  // Move every committed page from the WAL into fitness.db and empty the WAL, so the main
  // file alone holds the whole database. No other connection exists, so nothing can block.
  const checkpoint = await connection.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  const row = checkpoint.rows[0] ?? {};
  if (row.busy !== 0 || row.log !== row.checkpointed) {
    throw new Error(
      `WAL checkpoint incomplete (busy ${String(row.busy)}, log ${String(row.log)}, checkpointed ${String(row.checkpointed)}).`,
    );
  }

  const temp = `${backup}.tmp`;
  removeQuietly(files, temp, `${temp}-wal`, `${temp}-shm`);
  try {
    await files.copyDatabase(databaseName, temp);
    const size = files.size(temp);
    const expected = files.databaseSize(databaseName);
    if (size === 0 || size !== expected) {
      throw new Error(`The copy has ${size} bytes, expected ${expected}.`);
    }
    const version = await readBackupVersion(connection, files, temp);
    if (version !== currentVersion) {
      throw new Error(`The copy has schema v${version}, expected v${currentVersion}.`);
    }
    await files.move(temp, backup);
  } catch (error) {
    removeQuietly(files, temp);
    throw error;
  }
  return backup;
}

/** Delete backups for older targets, keeping only `keep`. Best effort. */
function removeOlderBackups(files: DatabaseFiles, databaseName: string, keepVersion: number): void {
  for (let version = 1; version < keepVersion; version++) {
    const name = backupFileName(databaseName, version);
    removeQuietly(files, name, `${name}.tmp`);
  }
}

/**
 * Bring `connection` (the open, verified database `databaseName`) up to the newest
 * migration. Must run before anything else uses the connection.
 */
export async function migrate(
  connection: NativeConnection,
  databaseName: string,
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  const migrations = options.migrations ?? MIGRATIONS;
  const files = options.files ?? databaseFiles;
  validateMigrations(migrations);
  const latest = migrations.length;

  let current: number;
  try {
    current = await readUserVersion(connection);
  } catch (error) {
    throw new DatabaseMigrationError(`Could not read the schema version of ${databaseName}.`, {
      cause: error,
    });
  }
  if (current > latest) throw new DatabaseTooNewError(current, latest);

  const pending = migrations.slice(current);
  if (pending.length === 0) {
    return { fromVersion: current, schemaVersion: current, applied: [], backup: null };
  }

  let backup: string;
  try {
    backup = await backUp(connection, files, databaseName, current, latest);
  } catch (error) {
    throw new DatabaseMigrationError(
      `Could not back up ${databaseName} before updating it to schema v${latest}. Nothing was changed.`,
      { cause: error },
    );
  }

  const applied: number[] = [];
  for (const migration of pending) {
    try {
      await connection.transaction(async (tx) => {
        await migration.up(tx);
        // In the same transaction, so the version and the changes commit or roll back together.
        // The version is a validated integer; PRAGMA takes no bound parameters.
        await tx.execute(`PRAGMA user_version = ${migration.version}`);
      });
    } catch (error) {
      const at = migration.version - 1;
      throw new DatabaseMigrationError(
        `Could not update ${databaseName} to schema v${migration.version} (${migration.name}). That step was rolled back, so the database is at schema v${at}. The backup from before the update was kept.`,
        { cause: error },
      );
    }
    applied.push(migration.version);
  }

  let after: number;
  try {
    after = await readUserVersion(connection);
  } catch (error) {
    throw new DatabaseMigrationError(`Could not read the schema version of ${databaseName}.`, {
      cause: error,
    });
  }
  if (after !== latest) {
    throw new DatabaseMigrationError(
      `${databaseName} is at schema v${after} after migrating, expected v${latest}. The backup from before the update was kept.`,
    );
  }

  removeOlderBackups(files, databaseName, latest);
  return { fromVersion: current, schemaVersion: latest, applied, backup };
}
