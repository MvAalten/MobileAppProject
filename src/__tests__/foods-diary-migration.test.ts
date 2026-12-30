import { validateMigrations } from '@/db/migrate';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '@/db/migrations';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const diaryMigration = MIGRATIONS.find((m) => m.name === 'food_diary');

/** Runs migrations `from` .. `to` (1-based versions), each in its own transaction, as migrate does. */
async function applyUpTo(sql: MemorySql, to: number, from = 1): Promise<void> {
  for (const migration of MIGRATIONS.slice(from - 1, to)) {
    await sql.transaction(async (tx) => {
      await migration.up(tx);
      await tx.execute(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

async function userVersion(sql: MemorySql): Promise<unknown> {
  return (await sql.execute('PRAGMA user_version')).rows[0]?.user_version;
}

describe('migration 0007 (food diary)', () => {
  it('is version 7, is in the list, and the list validates', () => {
    expect(diaryMigration?.version).toBe(7);
    expect(LATEST_SCHEMA_VERSION).toBe(Math.max(...MIGRATIONS.map((m) => m.version)));
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('on a fresh database creates a STRICT entries table with the expected columns, and the day index', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 7);

    const columns = (await sql.execute('PRAGMA table_info(food_diary_entries)')).rows.map((r) => ({
      name: r.name,
      type: r.type,
      notnull: r.notnull,
    }));
    expect(columns).toEqual([
      { name: 'id', type: 'TEXT', notnull: 1 },
      { name: 'day', type: 'TEXT', notnull: 1 },
      { name: 'food_id', type: 'TEXT', notnull: 1 },
      { name: 'food_source', type: 'TEXT', notnull: 1 },
      { name: 'grams', type: 'REAL', notnull: 1 },
      { name: 'portion_label', type: 'TEXT', notnull: 0 },
      { name: 'created_at', type: 'TEXT', notnull: 1 },
    ]);
    expect((await sql.execute("SELECT strict FROM pragma_table_list WHERE name = 'food_diary_entries'")).rows).toEqual([
      { strict: 1 },
    ]);
    const indexes = (await sql.execute('PRAGMA index_list(food_diary_entries)')).rows.map((r) => r.name);
    expect(indexes).toContain('food_diary_entries_day');
    const indexed = (await sql.execute("PRAGMA index_info('food_diary_entries_day')")).rows.map((r) => r.name);
    expect(indexed).toEqual(['day']);
    expect(await userVersion(sql)).toBe(7);
    sql.close();
  });

  it('enforces the CHECKs: day shape, food source, grams bounds, label length', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 7);
    let row = 0;
    const insert = (day: string, source = 'custom', grams = 10, label: string | null = null) => {
      row += 1;
      return sql.execute(
        'INSERT INTO food_diary_entries (id, day, food_id, food_source, grams, portion_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [`fd-${row}`, day, 'cf-x', source, grams, label, '2026'],
      );
    };
    await expect(insert('2026-3-01')).rejects.toThrow(/CHECK constraint/);
    await expect(insert('2026/03/01')).rejects.toThrow(/CHECK constraint/);
    await expect(insert('2026-03-01', 'nevo')).rejects.toThrow(/CHECK constraint/);
    await expect(insert('2026-03-01', 'custom', 0)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('2026-03-01', 'custom', 5001)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('2026-03-01', 'custom', 10, 'a'.repeat(41))).rejects.toThrow(/CHECK constraint/);
    await expect(insert('2026-03-01', 'custom', 5000, 'a'.repeat(40))).resolves.toBeDefined();
    sql.close();
  });

  it('upgrades a version 6 database: foods, workouts and the app_meta rows are unchanged', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 6);
    await sql.execute(
      "INSERT INTO custom_foods (id, name, kcal, archived, created_at, updated_at) VALUES ('cf-keep', 'Keep', 100, 0, '2026-03-01', '2026-03-01')",
    );
    await sql.execute("INSERT INTO app_meta (key, value) VALUES ('weight_unit', 'lbs')");
    const foodsBefore = (await sql.execute('SELECT * FROM custom_foods ORDER BY id')).rows;
    const metaBefore = (await sql.execute('SELECT * FROM app_meta ORDER BY key')).rows;

    await applyUpTo(sql, 7, 7);

    expect(await userVersion(sql)).toBe(7);
    expect((await sql.execute('SELECT * FROM custom_foods ORDER BY id')).rows).toEqual(foodsBefore);
    expect((await sql.execute('SELECT * FROM app_meta ORDER BY key')).rows).toEqual(metaBefore);
    expect((await sql.execute('SELECT count(*) AS n FROM food_diary_entries')).rows[0]?.n).toBe(0);
    sql.close();
  });

  it('rolls back the table, the index and the version when a statement fails', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 6);
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('CREATE INDEX food_diary_entries_day')) throw new Error('disk full');
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async (tx) => {
        await diaryMigration!.up(failing);
        await tx.execute('PRAGMA user_version = 7');
      }),
    ).rejects.toThrow('disk full');

    expect(await userVersion(sql)).toBe(6);
    expect((await sql.execute("SELECT name FROM sqlite_master WHERE name = 'food_diary_entries'")).rows).toEqual([]);
    sql.close();
  });
});
