import { DatabaseOpenError } from './errors';
import { toSqlCipherRawKey } from './key';
import { migrate, type MigrateOptions } from './migrate';
import { openNativeConnection, type NativeConnection } from './native';

export { DatabaseMigrationError, DatabaseOpenError, DatabaseTooNewError } from './errors';

/** File name of the app database, in the app's private storage. */
export const DATABASE_NAME = 'fitness.db';

export type Database = {
  connection: NativeConnection;
  /** `PRAGMA cipher_version`, for example "4.21.0 community". */
  cipherVersion: string;
  /** `PRAGMA user_version` after migrating: the newest schema the app knows. */
  schemaVersion: number;
};

/**
 * Open or create `fitness.db`, encrypted with `key` (64 hex characters, used as a
 * raw SQLCipher key). Then, in order: set a 5 s busy timeout, check that SQLCipher
 * reports a `cipher_version`, read `sqlite_master` (fails with a wrong key or a
 * plaintext file), set `temp_store = MEMORY`, switch to WAL, and run the schema migrations (`migrate.ts`: backup
 * copy first, one transaction per migration). A plaintext `fitness.db` is rejected, never
 * migrated or deleted. If any step fails, the connection is closed and a
 * DatabaseOpenError (or its subclass DatabaseTooNewError or DatabaseMigrationError) is
 * thrown. There is no fallback to an unencrypted database.
 * The app opens through `getDatabase` (connection.ts), which calls this once per run.
 * `migrations` is for tests; the app always uses the default options.
 */
export async function openDatabase(key: string, migrations: MigrateOptions = {}): Promise<Database> {
  let rawKey: string;
  try {
    rawKey = toSqlCipherRawKey(key);
  } catch (error) {
    throw new DatabaseOpenError((error as Error).message);
  }

  let connection: NativeConnection;
  try {
    connection = openNativeConnection(DATABASE_NAME, rawKey);
  } catch (error) {
    throw new DatabaseOpenError(`Could not open ${DATABASE_NAME}.`, { cause: error });
  }

  try {
    // Wait up to 5 s for a lock held by another connection instead of failing at once.
    await connection.execute('PRAGMA busy_timeout = 5000');

    const version = await connection.execute('PRAGMA cipher_version');
    const cipherVersion = version.rows[0]?.cipher_version;
    if (typeof cipherVersion !== 'string' || cipherVersion.trim() === '') {
      throw new DatabaseOpenError(
        'SQLCipher is not available (PRAGMA cipher_version is empty). Refusing to use an unencrypted database.',
      );
    }

    try {
      // The first read of the file: fails if the key does not match.
      await connection.execute('SELECT count(*) AS count FROM sqlite_master');
    } catch (error) {
      throw new DatabaseOpenError(
        `Could not read ${DATABASE_NAME} (wrong key, not encrypted, or locked).`,
        { cause: error },
      );
    }

    // Temp tables, indexes and sort or join spill stay in RAM, never in a file on disk. This is
    // per connection, so it is set on every open. op-sqlite already compiles SQLCipher with
    // SQLITE_TEMP_STORE=3 (android/CMakeLists.txt), which keeps temp data in memory too; this
    // line states the same rule in the app.
    await connection.execute('PRAGMA temp_store = MEMORY');

    // WAL is the usual mode for an app database. On a new, empty database this
    // also writes the first (encrypted) page, so the file is never left empty.
    const journal = await connection.execute('PRAGMA journal_mode = WAL');
    const mode = journal.rows[0]?.journal_mode;
    if (typeof mode !== 'string' || mode.toLowerCase() !== 'wal') {
      throw new DatabaseOpenError(
        `Could not switch ${DATABASE_NAME} to WAL journal mode (got ${String(mode)}).`,
      );
    }

    // Last, after the file is proven to be encrypted with this key: bring the schema up to
    // date. Throws DatabaseTooNewError or DatabaseMigrationError (both DatabaseOpenErrors).
    const { schemaVersion } = await migrate(connection, DATABASE_NAME, migrations);

    return { connection, cipherVersion: cipherVersion.trim(), schemaVersion };
  } catch (error) {
    safeClose(connection);
    if (error instanceof DatabaseOpenError) throw error;
    throw new DatabaseOpenError(`Could not verify encryption of ${DATABASE_NAME}.`, {
      cause: error,
    });
  }
}

/**
 * Only for a connection that failed its checks; the app's working connection is never
 * closed (see `connection.ts`). `NativeConnection.close` keeps the op-sqlite object
 * reachable after closing it, which is what makes closing safe (see `native.ts`).
 */
function safeClose(connection: NativeConnection): void {
  try {
    connection.close();
  } catch {
    // Already closed, or the native side is gone. Nothing left to release.
  }
}
