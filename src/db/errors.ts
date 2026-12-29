/**
 * The errors `openDatabase` can throw. They live in their own file so that `database.ts`
 * and `migrate.ts` can both use them without importing each other. No message ever
 * contains the key; a native error is attached as `cause` unchanged.
 */

/** Thrown when the database cannot be opened as an encrypted SQLCipher database. */
export class DatabaseOpenError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DatabaseOpenError';
  }
}

/**
 * `PRAGMA user_version` is higher than the newest migration this app knows: the file was
 * written by a newer app version. Nothing was changed; the app never downgrades a schema.
 */
export class DatabaseTooNewError extends DatabaseOpenError {
  readonly foundVersion: number;
  readonly supportedVersion: number;

  constructor(foundVersion: number, supportedVersion: number) {
    super(
      `The database is from a newer app version (schema v${foundVersion}; this app supports up to v${supportedVersion}). It was not changed.`,
    );
    this.name = 'DatabaseTooNewError';
    this.foundVersion = foundVersion;
    this.supportedVersion = supportedVersion;
  }
}

/**
 * The schema could not be brought up to date: the backup before migrating failed, a
 * migration failed (its transaction was rolled back), or the migration list itself is
 * broken. Migrations that committed before the failure stay committed, each one whole.
 */
export class DatabaseMigrationError extends DatabaseOpenError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DatabaseMigrationError';
  }
}
