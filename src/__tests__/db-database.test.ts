import { DATABASE_NAME, DatabaseOpenError, openDatabase } from '@/db/database';
import { DatabaseMigrationError, DatabaseTooNewError } from '@/db/errors';
import { LATEST_SCHEMA_VERSION } from '@/db/migrations';
import { openNativeConnection } from '@/db/native';

// A real op-sqlite import fails under Jest, so the native wrapper is replaced.
jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  databaseFiles: {},
}));

const KEY = 'ab12'.repeat(16);
const mockOpen = openNativeConnection as jest.Mock;

type Handler = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;

/** A fake connection: `overrides` replace the default answer for a statement. */
function makeConnection(overrides: Record<string, Handler> = {}) {
  const defaults: Record<string, Handler> = {
    'PRAGMA busy_timeout = 5000': async () => ({ rows: [{ timeout: 5000 }] }),
    'PRAGMA cipher_version': async () => ({ rows: [{ cipher_version: '4.21.0 community' }] }),
    'SELECT count(*) AS count FROM sqlite_master': async () => ({ rows: [{ count: 0 }] }),
    'PRAGMA temp_store = MEMORY': async () => ({ rows: [] }),
    'PRAGMA journal_mode = WAL': async () => ({ rows: [{ journal_mode: 'wal' }] }),
    // Already at the newest schema, so migrate only reads the version.
    'PRAGMA main.user_version': async () => ({ rows: [{ user_version: LATEST_SCHEMA_VERSION }] }),
  };
  const handlers = { ...defaults, ...overrides };
  return {
    execute: jest.fn(async (sql: string) => {
      const handler = handlers[sql];
      if (!handler) throw new Error(`unexpected sql: ${sql}`);
      return handler(sql);
    }),
    transaction: jest.fn(),
    close: jest.fn(),
  };
}

function allText(...values: unknown[]): string {
  return values
    .map((value) =>
      value instanceof Error ? `${value.name} ${value.message} ${String(value.cause ?? '')}` : String(value),
    )
    .join(' ');
}

beforeEach(() => {
  mockOpen.mockReset();
});

describe('openDatabase: key validation', () => {
  const invalid: [string, unknown][] = [
    ['empty', ''],
    ['63 characters', 'a'.repeat(63)],
    ['65 characters', 'a'.repeat(65)],
    ['non-hex', 'z'.repeat(64)],
    ['already wrapped', `x'${KEY}'`],
    ['trailing newline', `${KEY}\n`],
    ['a non-string', 42],
  ];

  it.each(invalid)('rejects an invalid key (%s) without calling the native open', async (_n, key) => {
    const error = await openDatabase(key as string).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).name).toBe('DatabaseOpenError');
    expect(mockOpen).not.toHaveBeenCalled();
    if (typeof key === 'string' && key.length > 0) {
      expect((error as Error).message).not.toContain(key.trim());
    }
  });

  it('accepts uppercase hex', async () => {
    const connection = makeConnection();
    mockOpen.mockReturnValue(connection);
    const upper = KEY.toUpperCase();
    await openDatabase(upper);
    expect(mockOpen).toHaveBeenCalledWith(DATABASE_NAME, `x'${upper}'`);
  });
});

describe('openDatabase: success', () => {
  it('passes the raw key as x\'...\' with the database name', async () => {
    mockOpen.mockReturnValue(makeConnection());
    await openDatabase(KEY);
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith('fitness.db', `x'${KEY}'`);
  });

  it('runs busy_timeout, cipher_version, the sqlite_master read, temp_store, WAL, then the schema version, in that order', async () => {
    const connection = makeConnection();
    mockOpen.mockReturnValue(connection);
    const db = await openDatabase(KEY);
    expect(connection.execute.mock.calls.map((call) => call[0])).toEqual([
      'PRAGMA busy_timeout = 5000',
      'PRAGMA cipher_version',
      'SELECT count(*) AS count FROM sqlite_master',
      'PRAGMA temp_store = MEMORY',
      'PRAGMA journal_mode = WAL',
      'PRAGMA main.user_version',
    ]);
    expect(db.cipherVersion).toBe('4.21.0 community');
    expect(db.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(connection.transaction).not.toHaveBeenCalled();
    expect(db.connection).toBe(connection);
    expect(connection.close).not.toHaveBeenCalled();
  });

  it('trims the cipher version', async () => {
    mockOpen.mockReturnValue(
      makeConnection({ 'PRAGMA cipher_version': async () => ({ rows: [{ cipher_version: ' 4.5.0 \n' }] }) }),
    );
    expect((await openDatabase(KEY)).cipherVersion).toBe('4.5.0');
  });

  it('accepts "WAL" in uppercase', async () => {
    mockOpen.mockReturnValue(
      makeConnection({ 'PRAGMA journal_mode = WAL': async () => ({ rows: [{ journal_mode: 'WAL' }] }) }),
    );
    await expect(openDatabase(KEY)).resolves.toMatchObject({ cipherVersion: '4.21.0 community' });
  });
});

describe('openDatabase: failures', () => {
  it('throws when the native open throws, and does not leak the key', async () => {
    mockOpen.mockImplementation(() => {
      throw new Error('native boom');
    });
    const error = await openDatabase(KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).message).toBe('Could not open fitness.db.');
    expect((error as Error).message).not.toContain(KEY);
  });

  it.each([
    ['empty', ''],
    ['whitespace', '   '],
    ['missing', undefined],
  ])('closes and throws when cipher_version is %s', async (_n, value) => {
    const connection = makeConnection({
      'PRAGMA cipher_version': async () => ({ rows: value === undefined ? [] : [{ cipher_version: value }] }),
    });
    mockOpen.mockReturnValue(connection);
    const error = await openDatabase(KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).message).toMatch(/SQLCipher is not available/);
    expect(connection.close).toHaveBeenCalledTimes(1);
    // Never got as far as reading or switching the journal mode.
    expect(connection.execute).toHaveBeenCalledTimes(2);
  });

  it('closes and throws a neutral error when the sqlite_master read fails (wrong key)', async () => {
    const cause = new Error(`file is not a database (key ${KEY})`);
    const connection = makeConnection({
      'SELECT count(*) AS count FROM sqlite_master': async () => {
        throw cause;
      },
    });
    mockOpen.mockReturnValue(connection);
    const error = await openDatabase(KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).message).toBe(
      'Could not read fitness.db (wrong key, not encrypted, or locked).',
    );
    expect((error as Error).message).not.toContain(KEY);
    expect((error as Error).cause).toBe(cause);
    expect(connection.close).toHaveBeenCalledTimes(1);
    expect(connection.execute).not.toHaveBeenCalledWith('PRAGMA journal_mode = WAL');
  });

  it.each([
    ['delete', { journal_mode: 'delete' }],
    ['memory', { journal_mode: 'memory' }],
    ['a non-string', { journal_mode: 5 }],
  ])('closes and throws when journal_mode is %s', async (_n, row) => {
    const connection = makeConnection({
      'PRAGMA journal_mode = WAL': async () => ({ rows: [row] }),
    });
    mockOpen.mockReturnValue(connection);
    const error = await openDatabase(KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).message).toMatch(/WAL journal mode/);
    expect(connection.close).toHaveBeenCalledTimes(1);
  });

  it('closes and throws when journal_mode returns no rows', async () => {
    const connection = makeConnection({ 'PRAGMA journal_mode = WAL': async () => ({ rows: [] }) });
    mockOpen.mockReturnValue(connection);
    await expect(openDatabase(KEY)).rejects.toBeInstanceOf(DatabaseOpenError);
    expect(connection.close).toHaveBeenCalledTimes(1);
  });

  it('wraps an unexpected pragma error in DatabaseOpenError and closes', async () => {
    const connection = makeConnection({
      'PRAGMA busy_timeout = 5000': async () => {
        throw new Error('disk I/O error');
      },
    });
    mockOpen.mockReturnValue(connection);
    const error = await openDatabase(KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).message).toBe('Could not verify encryption of fitness.db.');
    expect(connection.close).toHaveBeenCalledTimes(1);
  });

  it('still throws DatabaseOpenError when close itself throws', async () => {
    const connection = makeConnection({ 'PRAGMA cipher_version': async () => ({ rows: [] }) });
    connection.close.mockImplementation(() => {
      throw new Error('already closed');
    });
    mockOpen.mockReturnValue(connection);
    await expect(openDatabase(KEY)).rejects.toThrow(/SQLCipher is not available/);
  });

  it('no failure message or name contains the key', async () => {
    const failures: Record<string, Handler>[] = [
      { 'PRAGMA cipher_version': async () => ({ rows: [] }) },
      {
        'SELECT count(*) AS count FROM sqlite_master': async () => {
          throw new Error('nope');
        },
      },
      { 'PRAGMA journal_mode = WAL': async () => ({ rows: [{ journal_mode: 'off' }] }) },
    ];
    for (const overrides of failures) {
      mockOpen.mockReturnValue(makeConnection(overrides));
      const error = await openDatabase(KEY).catch((e: unknown) => e);
      expect(allText(error)).not.toContain(KEY);
    }
  });
});

describe('openDatabase: migrations', () => {
  const files = {
    databaseSize: () => 4096,
    copyDatabase: jest.fn(async () => {}),
    path: (name: string) => `/files/db-backups/${name}`,
    exists: () => false,
    size: () => 4096,
    move: jest.fn(async () => {}),
    remove: jest.fn(),
  };

  it('migrates a new database after the encryption checks, and returns its schema version', async () => {
    // A new database at user_version 0; the transaction fake applies `PRAGMA user_version = N`.
    const connection = makeConnection();
    let version = 0;
    connection.execute.mockImplementation(async (sql: string) => {
      if (sql === 'PRAGMA main.user_version') return { rows: [{ user_version: version }] };
      if (sql === 'PRAGMA cipher_version') return { rows: [{ cipher_version: '4.21.0 community' }] };
      if (sql === 'PRAGMA journal_mode = WAL') return { rows: [{ journal_mode: 'wal' }] };
      if (sql === 'PRAGMA wal_checkpoint(TRUNCATE)') return { rows: [{ busy: 0, log: 0, checkpointed: 0 }] };
      if (sql === 'PRAGMA migration_backup.user_version') return { rows: [{ user_version: 0 }] };
      return { rows: [{}] };
    });
    connection.transaction.mockImplementation(async (fn) => {
      await fn({
        execute: async (sql: string) => {
          const m = /^PRAGMA user_version = (\d+)$/.exec(sql);
          if (m) version = Number(m[1]);
          return { rows: [] };
        },
      });
    });
    mockOpen.mockReturnValue(connection);
    const db = await openDatabase(KEY, { files });
    expect(db.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    const sql = connection.execute.mock.calls.map((call) => call[0]);
    expect(sql.indexOf('PRAGMA journal_mode = WAL')).toBeLessThan(sql.indexOf('PRAGMA wal_checkpoint(TRUNCATE)'));
    expect(files.copyDatabase).toHaveBeenCalledWith('fitness.db', `fitness.db.pre-v${LATEST_SCHEMA_VERSION}.bak.tmp`);
    expect(connection.transaction).toHaveBeenCalledTimes(LATEST_SCHEMA_VERSION);
    expect(connection.close).not.toHaveBeenCalled();
  });

  it('closes and passes DatabaseTooNewError through unchanged', async () => {
    const connection = makeConnection({
      'PRAGMA main.user_version': async () => ({ rows: [{ user_version: LATEST_SCHEMA_VERSION + 1 }] }),
    });
    mockOpen.mockReturnValue(connection);
    const error = await openDatabase(KEY, { files }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseTooNewError);
    expect((error as DatabaseTooNewError).foundVersion).toBe(LATEST_SCHEMA_VERSION + 1);
    expect(connection.close).toHaveBeenCalledTimes(1);
    expect(allText(error)).not.toContain(KEY);
  });

  it('closes and passes DatabaseMigrationError through unchanged', async () => {
    const connection = makeConnection({
      'PRAGMA main.user_version': async () => ({ rows: [{ user_version: 0 }] }),
      'PRAGMA wal_checkpoint(TRUNCATE)': async () => {
        throw new Error('disk I/O error');
      },
    });
    mockOpen.mockReturnValue(connection);
    const error = await openDatabase(KEY, { files }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect((error as Error).message).toBe(
      `Could not back up fitness.db before updating it to schema v${LATEST_SCHEMA_VERSION}. Nothing was changed.`,
    );
    expect(connection.close).toHaveBeenCalledTimes(1);
    expect(connection.transaction).not.toHaveBeenCalled();
    expect(allText(error)).not.toContain(KEY);
  });
});
