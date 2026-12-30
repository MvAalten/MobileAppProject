import { validateMigrations } from '@/db/migrate';
import { MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';

import { openMemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const exercisesMigration = MIGRATIONS.find((m) => m.name === 'exercises');

/** Schema v1 exactly as migration 0001 leaves it, so 0002 runs on a real earlier database. */
async function openAtV1() {
  const sql = openMemorySql();
  await sql.execute('CREATE TABLE app_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT');
  await sql.execute('PRAGMA user_version = 1');
  return sql;
}

describe('migration 0002 (exercises)', () => {
  it('is version 2 in the migration list, which validates', () => {
    expect(exercisesMigration?.version).toBe(2);
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('creates the table, seeds the library, and keeps app_meta', async () => {
    const sql = await openAtV1();
    await sql.transaction(async (tx) => {
      await exercisesMigration!.up(tx);
      await tx.execute('PRAGMA user_version = 2');
    });

    const columns = (await sql.execute('PRAGMA table_info(exercises)')).rows.map((r) => r.name);
    expect(columns).toEqual([
      'id',
      'name',
      'category',
      'primary_muscles',
      'secondary_muscles',
      'equipment',
      'instructions',
      'source',
      'archived',
      'created_at',
    ]);
    const n = await sql.execute('SELECT count(*) AS n FROM exercises WHERE archived = 0');
    expect(Number(n.rows[0]?.n)).toBe(EXERCISE_SEED.exercises.length);
    expect((await sql.execute('PRAGMA user_version')).rows[0]?.user_version).toBe(2);
    expect((await sql.execute('SELECT count(*) AS n FROM app_meta')).rows[0]?.n).toBe(0);
    sql.close();
  });

  it('rolls back the table and the version when the seed insert fails', async () => {
    const sql = await openAtV1();
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('INSERT OR IGNORE INTO exercises') && params?.[0] === EXERCISE_SEED.exercises[5]!.id) {
          throw new Error('disk full');
        }
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async () => {
        await exercisesMigration!.up(failing);
        await sql.execute('PRAGMA user_version = 2');
      }),
    ).rejects.toThrow('disk full');

    expect((await sql.execute('PRAGMA user_version')).rows[0]?.user_version).toBe(1);
    const tables = await sql.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'exercises'");
    expect(tables.rows).toEqual([]);
    sql.close();
  });
});
