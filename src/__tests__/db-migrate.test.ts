import { DatabaseMigrationError, DatabaseOpenError, DatabaseTooNewError } from '@/db/errors';
import { backupFileName, migrate, validateMigrations } from '@/db/migrate';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, type Migration } from '@/db/migrations';
import type { DatabaseFiles, NativeConnection, NativeTransaction, Row } from '@/db/native';

// migrate.ts imports the real native module for its default file functions.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const DB = 'fitness.db';
const KEY = 'main-key';

/** What a database file holds, as far as these tests care. */
type FileContent = { key: string; userVersion: number; tables: string[] };

/**
 * A small model of one SQLCipher connection plus its folder: `user_version` and tables, with
 * transactions that only become visible on COMMIT, ATTACH that needs the main key, and a
 * file map for the backup copy. `log` records every statement and file operation in order.
 */
function makeWorld(options: { userVersion?: number; tables?: string[] } = {}) {
  const log: string[] = [];
  const state = { userVersion: options.userVersion ?? 0, tables: [...(options.tables ?? [])] };
  const files = new Map<string, FileContent>();
  let attached: FileContent | null = null;
  let inTransaction = false;
  const fail: { sql?: string | RegExp; copy?: boolean; checkpointBusy?: boolean; sizeMismatch?: boolean } = {};

  const snapshot = (): FileContent => ({ key: KEY, userVersion: state.userVersion, tables: [...state.tables] });
  const matches = (sql: string) =>
    fail.sql !== undefined && (typeof fail.sql === 'string' ? sql === fail.sql : fail.sql.test(sql));

  function run(sql: string, params: unknown[] | undefined, view: { userVersion: number; tables: string[] }): Row[] {
    log.push(params ? `${sql} ${JSON.stringify(params)}` : sql);
    if (matches(sql)) throw new Error(`boom: ${sql}`);
    if (sql === 'PRAGMA main.user_version') return [{ user_version: view.userVersion }];
    if (sql === 'PRAGMA wal_checkpoint(TRUNCATE)') {
      return [fail.checkpointBusy ? { busy: 1, log: 3, checkpointed: 1 } : { busy: 0, log: 0, checkpointed: 0 }];
    }
    let m = /^PRAGMA user_version = (\d+)$/.exec(sql);
    if (m) {
      if (!inTransaction) throw new Error('user_version set outside a transaction');
      view.userVersion = Number(m[1]);
      return [];
    }
    m = /^CREATE TABLE (\w+)/.exec(sql);
    if (m) {
      view.tables.push(m[1]);
      return [];
    }
    if (sql === 'ATTACH DATABASE ? AS migration_backup') {
      const path = String(params?.[0]);
      const name = path.replace('/data/files/db-backups/', '');
      const content = files.get(name);
      if (!content || content.key !== KEY) throw new Error('file is not a database');
      attached = content;
      return [];
    }
    if (sql === 'SELECT count(*) AS count FROM migration_backup.sqlite_master') {
      if (!attached) throw new Error('no such table');
      return [{ count: attached.tables.length }];
    }
    if (sql === 'PRAGMA migration_backup.user_version') return [{ user_version: attached?.userVersion }];
    if (sql === 'DETACH DATABASE migration_backup') {
      attached = null;
      return [];
    }
    return [];
  }

  const connection: NativeConnection & { close: jest.Mock } = {
    execute: jest.fn(async (sql: string, params?: (string | number | null)[]) => ({ rows: run(sql, params, state) })),
    transaction: jest.fn(async (fn: (tx: NativeTransaction) => Promise<void>) => {
      // Like op-sqlite: BEGIN, fn, COMMIT; ROLLBACK and rethrow on error.
      log.push('BEGIN');
      inTransaction = true;
      const staged = { userVersion: state.userVersion, tables: [...state.tables] };
      try {
        await fn({ execute: async (sql, params) => ({ rows: run(sql, params, staged) }) });
        log.push('COMMIT');
        state.userVersion = staged.userVersion;
        state.tables = staged.tables;
      } catch (error) {
        log.push('ROLLBACK');
        throw error;
      } finally {
        inTransaction = false;
      }
    }),
    close: jest.fn(),
  };

  const fileApi: DatabaseFiles = {
    databaseSize: (name) => (name === DB ? 4096 : 0),
    copyDatabase: jest.fn(async (from: string, to: string) => {
      log.push(`copy ${from} -> ${to}`);
      if (fail.copy) throw new Error('ENOSPC');
      if (from !== DB) throw new Error(`not the database: ${from}`);
      if (files.has(to)) throw new Error('exists');
      files.set(to, snapshot());
    }),
    path: (name) => `/data/files/db-backups/${name}`,
    exists: (name) => files.has(name),
    size: (name) => {
      if (!files.has(name)) return 0;
      return fail.sizeMismatch ? 100 : 4096;
    },
    move: jest.fn(async (from: string, to: string) => {
      log.push(`move ${from} -> ${to}`);
      files.set(to, files.get(from)!);
      files.delete(from);
    }),
    remove: jest.fn((name: string) => {
      if (files.delete(name)) log.push(`remove ${name}`);
    }),
  };

  return { log, state, files, connection, fileApi, fail };
}

function migration(version: number, name = `m${version}`, up?: Migration['up']): Migration {
  return {
    version,
    name,
    up: up ?? (async (tx) => void (await tx.execute(`CREATE TABLE t${version} (x)`))),
  };
}

const three = [migration(1), migration(2), migration(3)];

describe('the migration list', () => {
  it('is contiguous from 1, with unique snake_case names and up functions', () => {
    expect(MIGRATIONS.length).toBeGreaterThan(0);
    MIGRATIONS.forEach((m, index) => {
      expect(m.version).toBe(index + 1);
      expect(m.name).toMatch(/^[a-z0-9_]+$/);
      expect(typeof m.up).toBe('function');
    });
    expect(new Set(MIGRATIONS.map((m) => m.name)).size).toBe(MIGRATIONS.length);
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
    expect(LATEST_SCHEMA_VERSION).toBe(MIGRATIONS.length);
  });

  it('migration 1 creates app_meta and nothing else', async () => {
    const tx = { execute: jest.fn(async () => ({ rows: [] })) };
    await MIGRATIONS[0].up(tx);
    expect(tx.execute.mock.calls).toEqual([
      ['CREATE TABLE app_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT'],
    ]);
  });

  it.each<[string, Migration[]]>([
    ['starting at 0', [migration(0), migration(1)]],
    ['starting at 2', [migration(2)]],
    ['with a gap', [migration(1), migration(3)]],
    ['with a duplicate version', [migration(1), migration(1, 'other')]],
    ['out of order', [migration(2), migration(1)]],
    ['with a duplicate name', [migration(1, 'same'), migration(2, 'same')]],
    ['with a bad name', [migration(1, 'Not Snake')]],
    ['without up', [{ version: 1, name: 'x' } as unknown as Migration]],
  ])('rejects a list %s, before touching the database', async (_label, list) => {
    expect(() => validateMigrations(list)).toThrow(DatabaseMigrationError);
    const world = makeWorld();
    await expect(migrate(world.connection, DB, { migrations: list, files: world.fileApi })).rejects.toBeInstanceOf(
      DatabaseMigrationError,
    );
    expect(world.log).toEqual([]);
  });
});

describe('migrate: applying', () => {
  it('runs pending migrations in order, each in its own transaction with user_version inside it', async () => {
    const world = makeWorld();
    const result = await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(result).toEqual({ fromVersion: 0, schemaVersion: 3, applied: [1, 2, 3], backup: 'fitness.db.pre-v3.bak' });
    const fromFirstBegin = world.log.slice(world.log.indexOf('BEGIN'));
    expect(fromFirstBegin).toEqual([
      'BEGIN',
      'CREATE TABLE t1 (x)',
      'PRAGMA user_version = 1',
      'COMMIT',
      'BEGIN',
      'CREATE TABLE t2 (x)',
      'PRAGMA user_version = 2',
      'COMMIT',
      'BEGIN',
      'CREATE TABLE t3 (x)',
      'PRAGMA user_version = 3',
      'COMMIT',
      'PRAGMA main.user_version',
    ]);
    expect(world.connection.transaction).toHaveBeenCalledTimes(3);
    expect(world.state).toEqual({ userVersion: 3, tables: ['t1', 't2', 't3'] });
  });

  it('only runs the migrations after the current version', async () => {
    const world = makeWorld({ userVersion: 1, tables: ['t1'] });
    const result = await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(result.applied).toEqual([2, 3]);
    expect(result.fromVersion).toBe(1);
    expect(world.connection.transaction).toHaveBeenCalledTimes(2);
    expect(world.log).not.toContain('CREATE TABLE t1 (x)');
    expect(world.state.tables).toEqual(['t1', 't2', 't3']);
  });

  it('applies the real migration list to a new database', async () => {
    const world = makeWorld();
    const result = await migrate(world.connection, DB, { files: world.fileApi });
    expect(result.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(world.state.tables).toContain('app_meta');
  });

  it('never opens or closes a connection', async () => {
    const world = makeWorld();
    await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(world.connection.close).not.toHaveBeenCalled();
  });
});

describe('migrate: backup before migrating', () => {
  it('checkpoints, copies to a temp file, verifies it with the main key, then renames it, all before the first BEGIN', async () => {
    const world = makeWorld({ userVersion: 1, tables: ['t1'] });
    await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    const before = world.log.slice(0, world.log.indexOf('BEGIN'));
    expect(before).toEqual([
      'PRAGMA main.user_version',
      'PRAGMA wal_checkpoint(TRUNCATE)',
      'copy fitness.db -> fitness.db.pre-v3.bak.tmp',
      'ATTACH DATABASE ? AS migration_backup ["/data/files/db-backups/fitness.db.pre-v3.bak.tmp"]',
      'SELECT count(*) AS count FROM migration_backup.sqlite_master',
      'PRAGMA migration_backup.user_version',
      'DETACH DATABASE migration_backup',
      'move fitness.db.pre-v3.bak.tmp -> fitness.db.pre-v3.bak',
    ]);
    // The backup holds the database as it was before migrating, with the same key.
    expect(world.files.get('fitness.db.pre-v3.bak')).toEqual({ key: KEY, userVersion: 1, tables: ['t1'] });
    expect(world.files.has('fitness.db.pre-v3.bak.tmp')).toBe(false);
  });

  it('makes no backup, and changes nothing, when nothing is pending', async () => {
    const world = makeWorld({ userVersion: 3, tables: ['t1', 't2', 't3'] });
    world.files.set('fitness.db.pre-v3.bak', { key: KEY, userVersion: 2, tables: [] });
    const result = await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(result).toEqual({ fromVersion: 3, schemaVersion: 3, applied: [], backup: null });
    expect(world.log).toEqual(['PRAGMA main.user_version']);
    expect(world.fileApi.copyDatabase).not.toHaveBeenCalled();
    expect(world.fileApi.remove).not.toHaveBeenCalled();
    expect(world.connection.transaction).not.toHaveBeenCalled();
  });

  it('a second run after success does not migrate or back up again', async () => {
    const world = makeWorld();
    await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    world.log.length = 0;
    const again = await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(again.applied).toEqual([]);
    expect(world.log).toEqual(['PRAGMA main.user_version']);
  });

  it('keeps only the newest backup after a successful migration', async () => {
    const world = makeWorld({ userVersion: 2, tables: ['t1', 't2'] });
    world.files.set('fitness.db.pre-v1.bak', { key: KEY, userVersion: 0, tables: [] });
    world.files.set('fitness.db.pre-v2.bak', { key: KEY, userVersion: 1, tables: ['t1'] });
    await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect([...world.files.keys()]).toEqual(['fitness.db.pre-v3.bak']);
  });

  it.each([
    ['the checkpoint is blocked', (w: ReturnType<typeof makeWorld>) => (w.fail.checkpointBusy = true)],
    ['the checkpoint fails', (w: ReturnType<typeof makeWorld>) => (w.fail.sql = 'PRAGMA wal_checkpoint(TRUNCATE)')],
    ['the copy fails', (w: ReturnType<typeof makeWorld>) => (w.fail.copy = true)],
    ['the copy has the wrong size', (w: ReturnType<typeof makeWorld>) => (w.fail.sizeMismatch = true)],
    ['the copy cannot be attached with the key', (w: ReturnType<typeof makeWorld>) => (w.fail.sql = /^ATTACH/)],
    ['the copy cannot be read', (w: ReturnType<typeof makeWorld>) => (w.fail.sql = /sqlite_master/)],
  ])('does not migrate if %s, and leaves no temp file', async (_label, arrange) => {
    const world = makeWorld({ userVersion: 1, tables: ['t1'] });
    arrange(world);
    const error = await migrate(world.connection, DB, { migrations: three, files: world.fileApi }).catch((e) => e);
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect(error.message).toBe(
      'Could not back up fitness.db before updating it to schema v3. Nothing was changed.',
    );
    expect(error.cause).toBeInstanceOf(Error);
    expect(world.connection.transaction).not.toHaveBeenCalled();
    expect(world.state).toEqual({ userVersion: 1, tables: ['t1'] });
    expect(world.files.has('fitness.db.pre-v3.bak.tmp')).toBe(false);
    expect(world.files.has('fitness.db.pre-v3.bak')).toBe(false);
  });

  it('rejects a plaintext (or other-key) copy: ATTACH with the main key fails', async () => {
    const world = makeWorld();
    (world.fileApi.copyDatabase as jest.Mock).mockImplementation(async (_from: string, to: string) => {
      world.files.set(to, { key: '', userVersion: 0, tables: [] });
    });
    await expect(migrate(world.connection, DB, { migrations: three, files: world.fileApi })).rejects.toThrow(
      /Could not back up/,
    );
    expect(world.connection.transaction).not.toHaveBeenCalled();
  });

  it('rejects a copy whose schema version differs from the database', async () => {
    const world = makeWorld({ userVersion: 1, tables: ['t1'] });
    (world.fileApi.copyDatabase as jest.Mock).mockImplementation(async (_from: string, to: string) => {
      world.files.set(to, { key: KEY, userVersion: 0, tables: [] });
    });
    await expect(migrate(world.connection, DB, { migrations: three, files: world.fileApi })).rejects.toThrow(
      /Could not back up/,
    );
    expect(world.connection.transaction).not.toHaveBeenCalled();
  });

  it('after a failed attempt, keeps the existing backup for the same target instead of copying again', async () => {
    const world = makeWorld({ userVersion: 1, tables: ['t1'] });
    const original = { key: KEY, userVersion: 0, tables: [] };
    world.files.set('fitness.db.pre-v3.bak', original);
    await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(world.fileApi.copyDatabase).not.toHaveBeenCalled();
    expect(world.files.get('fitness.db.pre-v3.bak')).toBe(original);
  });

  it('replaces an existing backup for the same target that cannot be read', async () => {
    const world = makeWorld({ userVersion: 1, tables: ['t1'] });
    world.files.set('fitness.db.pre-v3.bak', { key: 'other', userVersion: 0, tables: [] });
    await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(world.fileApi.copyDatabase).toHaveBeenCalledTimes(1);
    expect(world.files.get('fitness.db.pre-v3.bak')).toEqual({ key: KEY, userVersion: 1, tables: ['t1'] });
  });

  it('names backups after the target version', () => {
    expect(backupFileName('fitness.db', 1)).toBe('fitness.db.pre-v1.bak');
  });
});

describe('migrate: failure', () => {
  const failing = [
    migration(1),
    migration(2, 'broken', async (tx) => {
      await tx.execute('CREATE TABLE t2 (x)');
      await tx.execute('INSERT INTO nowhere VALUES (1)');
    }),
    migration(3),
  ];

  it('rolls back the failing migration, stops, keeps earlier ones and the backup, and throws a typed error', async () => {
    const world = makeWorld();
    world.fail.sql = 'INSERT INTO nowhere VALUES (1)';
    const error = await migrate(world.connection, DB, { migrations: failing, files: world.fileApi }).catch((e) => e);
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect(error.name).toBe('DatabaseMigrationError');
    expect(error.message).toBe(
      'Could not update fitness.db to schema v2 (broken). That step was rolled back, so the database is at schema v1. The backup from before the update was kept.',
    );
    expect(error.cause.message).toBe('boom: INSERT INTO nowhere VALUES (1)');
    // v1 committed whole; nothing of v2 (not its table, not its version) is visible.
    expect(world.state).toEqual({ userVersion: 1, tables: ['t1'] });
    expect(world.log).toContain('ROLLBACK');
    expect(world.log).not.toContain('CREATE TABLE t3 (x)');
    expect(world.connection.transaction).toHaveBeenCalledTimes(2);
    expect(world.files.get('fitness.db.pre-v3.bak')).toEqual({ key: KEY, userVersion: 0, tables: [] });
  });

  it('a failure while setting user_version also rolls back the whole step', async () => {
    const world = makeWorld();
    world.fail.sql = 'PRAGMA user_version = 1';
    await expect(migrate(world.connection, DB, { migrations: three, files: world.fileApi })).rejects.toBeInstanceOf(
      DatabaseMigrationError,
    );
    expect(world.state).toEqual({ userVersion: 0, tables: [] });
    expect(world.files.has('fitness.db.pre-v3.bak')).toBe(true);
  });

  it('a retry after a failure re-runs only the failed step and reuses the backup', async () => {
    const world = makeWorld();
    world.fail.sql = 'CREATE TABLE t2 (x)';
    await expect(migrate(world.connection, DB, { migrations: three, files: world.fileApi })).rejects.toThrow();
    world.fail.sql = undefined;
    const result = await migrate(world.connection, DB, { migrations: three, files: world.fileApi });
    expect(result.applied).toEqual([2, 3]);
    expect(world.fileApi.copyDatabase).toHaveBeenCalledTimes(1);
    expect(world.files.get('fitness.db.pre-v3.bak')).toEqual({ key: KEY, userVersion: 0, tables: [] });
  });

  it('throws if user_version does not match the target after migrating', async () => {
    const world = makeWorld();
    // The final read reports another version than the one just committed.
    const execute = world.connection.execute as jest.Mock;
    const real = execute.getMockImplementation()!;
    execute.mockImplementation(async (sql: string, params?: (string | number | null)[]) =>
      sql === 'PRAGMA main.user_version' && world.state.userVersion === 1
        ? { rows: [{ user_version: 7 }] }
        : real(sql, params),
    );
    await expect(migrate(world.connection, DB, { migrations: [migration(1)], files: world.fileApi })).rejects.toThrow(
      'fitness.db is at schema v7 after migrating, expected v1. The backup from before the update was kept.',
    );
  });
});

describe('migrate: versions', () => {
  it('refuses a database from a newer app version, without writing or backing up', async () => {
    const world = makeWorld({ userVersion: 5 });
    const error = await migrate(world.connection, DB, { migrations: three, files: world.fileApi }).catch((e) => e);
    expect(error).toBeInstanceOf(DatabaseTooNewError);
    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect(error.name).toBe('DatabaseTooNewError');
    expect(error.foundVersion).toBe(5);
    expect(error.supportedVersion).toBe(3);
    expect(error.message).toBe(
      'The database is from a newer app version (schema v5; this app supports up to v3). It was not changed.',
    );
    expect(world.log).toEqual(['PRAGMA main.user_version']);
    expect(world.fileApi.copyDatabase).not.toHaveBeenCalled();
    expect(world.state.userVersion).toBe(5);
  });

  it.each([
    ['negative', -1],
    ['not an integer', 1.5],
    ['missing', undefined],
    ['a string', '1'],
  ])('throws a typed error when user_version is %s', async (_label, value) => {
    const world = makeWorld();
    (world.connection.execute as jest.Mock).mockResolvedValueOnce({ rows: [{ user_version: value }] });
    const error = await migrate(world.connection, DB, { migrations: three, files: world.fileApi }).catch((e) => e);
    expect(error).toBeInstanceOf(DatabaseMigrationError);
    expect(error.message).toBe('Could not read the schema version of fitness.db.');
    expect(world.connection.transaction).not.toHaveBeenCalled();
  });

  it('works with an empty migration list (schema v0)', async () => {
    const world = makeWorld();
    await expect(migrate(world.connection, DB, { migrations: [], files: world.fileApi })).resolves.toEqual({
      fromVersion: 0,
      schemaVersion: 0,
      applied: [],
      backup: null,
    });
  });
});
