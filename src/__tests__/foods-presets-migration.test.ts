import { validateMigrations } from '@/db/migrate';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '@/db/migrations';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const presetsMigration = MIGRATIONS.find((m) => m.name === 'meal_presets');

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

describe('migration 0008 (meal presets)', () => {
  it('is version 8, is the latest, and the list validates', () => {
    expect(presetsMigration?.version).toBe(8);
    expect(LATEST_SCHEMA_VERSION).toBe(8);
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('on a fresh database creates two STRICT tables with the expected columns and the position key', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 8);

    const columns = async (table: string) =>
      (await sql.execute(`PRAGMA table_info(${table})`)).rows.map((r) => ({
        name: r.name,
        type: r.type,
        notnull: r.notnull,
        dflt: r.dflt_value,
      }));
    expect(await columns('meal_presets')).toEqual([
      { name: 'id', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'name', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'archived', type: 'INTEGER', notnull: 1, dflt: '0' },
      { name: 'created_at', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'updated_at', type: 'TEXT', notnull: 1, dflt: null },
    ]);
    expect(await columns('meal_preset_items')).toEqual([
      { name: 'id', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'preset_id', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'position', type: 'INTEGER', notnull: 1, dflt: null },
      { name: 'food_id', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'food_source', type: 'TEXT', notnull: 1, dflt: null },
      { name: 'grams', type: 'REAL', notnull: 1, dflt: null },
      { name: 'portion_label', type: 'TEXT', notnull: 0, dflt: null },
    ]);
    expect(
      (
        await sql.execute(
          "SELECT name, strict FROM pragma_table_list WHERE name IN ('meal_presets', 'meal_preset_items') ORDER BY name",
        )
      ).rows,
    ).toEqual([
      { name: 'meal_preset_items', strict: 1 },
      { name: 'meal_presets', strict: 1 },
    ]);
    // origin 'u' is the UNIQUE (preset_id, position) constraint; 'pk' is the id primary key.
    const unique = (await sql.execute("PRAGMA index_list('meal_preset_items')")).rows.filter((r) => r.origin === 'u');
    expect(unique).toHaveLength(1);
    const keyed = (await sql.execute(`PRAGMA index_info('${unique[0]?.name}')`)).rows.map((r) => r.name);
    expect(keyed).toEqual(['preset_id', 'position']);
    expect(await userVersion(sql)).toBe(8);
    sql.close();
  });

  it('enforces the CHECKs: name length, archived flag, position, food source, grams and label', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 8);
    await sql.execute(
      "INSERT INTO meal_presets (id, name, archived, created_at, updated_at) VALUES ('mp-1', 'ok', 0, 'x', 'x')",
    );
    await expect(
      sql.execute("INSERT INTO meal_presets (id, name, created_at, updated_at) VALUES ('mp-2', '', 'x', 'x')"),
    ).rejects.toThrow(/CHECK constraint/);
    await expect(
      sql.execute("INSERT INTO meal_presets (id, name, created_at, updated_at) VALUES ('mp-3', ?, 'x', 'x')", [
        'a'.repeat(81),
      ]),
    ).rejects.toThrow(/CHECK constraint/);
    await expect(
      sql.execute("INSERT INTO meal_presets (id, name, archived, created_at, updated_at) VALUES ('mp-4', 'a', 2, 'x', 'x')"),
    ).rejects.toThrow(/CHECK constraint/);

    let row = 0;
    const insert = (position: number, source = 'custom', grams = 10, label: string | null = null) => {
      row += 1;
      return sql.execute(
        'INSERT INTO meal_preset_items (id, preset_id, position, food_id, food_source, grams, portion_label) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [`mpi-${row}`, 'mp-1', position, 'cf-x', source, grams, label],
      );
    };
    await expect(insert(50)).rejects.toThrow(/CHECK constraint/);
    await expect(insert(-1)).rejects.toThrow(/CHECK constraint/);
    await expect(insert(0, 'nevo')).rejects.toThrow(/CHECK constraint/);
    await expect(insert(0, 'custom', 0)).rejects.toThrow(/CHECK constraint/);
    await expect(insert(0, 'custom', 5001)).rejects.toThrow(/CHECK constraint/);
    await expect(insert(0, 'custom', 10, 'a'.repeat(41))).rejects.toThrow(/CHECK constraint/);
    await expect(insert(0, 'custom', 5000, 'a'.repeat(40))).resolves.toBeDefined();
    await expect(insert(0)).rejects.toThrow(/UNIQUE constraint/);
    await expect(insert(49)).resolves.toBeDefined();
    sql.close();
  });

  it('upgrades a version 7 database: foods, diary entries and app_meta are unchanged', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 7);
    await sql.execute(
      "INSERT INTO custom_foods (id, name, kcal, archived, created_at, updated_at) VALUES ('cf-keep', 'Keep', 100, 0, '2026-03-01', '2026-03-01')",
    );
    await sql.execute(
      "INSERT INTO food_diary_entries (id, day, food_id, food_source, grams, created_at) VALUES ('fd-keep', '2026-03-01', 'cf-keep', 'custom', 120, '2026-03-01')",
    );
    await sql.execute("INSERT INTO app_meta (key, value) VALUES ('kcal_goal', '2000')");
    const foodsBefore = (await sql.execute('SELECT * FROM custom_foods ORDER BY id')).rows;
    const entriesBefore = (await sql.execute('SELECT * FROM food_diary_entries ORDER BY id')).rows;
    const metaBefore = (await sql.execute('SELECT * FROM app_meta ORDER BY key')).rows;

    await applyUpTo(sql, 8, 8);

    expect(await userVersion(sql)).toBe(8);
    expect((await sql.execute('SELECT * FROM custom_foods ORDER BY id')).rows).toEqual(foodsBefore);
    expect((await sql.execute('SELECT * FROM food_diary_entries ORDER BY id')).rows).toEqual(entriesBefore);
    expect((await sql.execute('SELECT * FROM app_meta ORDER BY key')).rows).toEqual(metaBefore);
    expect((await sql.execute('SELECT count(*) AS n FROM meal_presets')).rows[0]?.n).toBe(0);
    sql.close();
  });

  it('rolls back the tables and the version when a statement fails', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 7);
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('CREATE TABLE meal_preset_items')) throw new Error('disk full');
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async (tx) => {
        await presetsMigration!.up(failing);
        await tx.execute('PRAGMA user_version = 8');
      }),
    ).rejects.toThrow('disk full');

    expect(await userVersion(sql)).toBe(7);
    expect((await sql.execute("SELECT name FROM sqlite_master WHERE name LIKE 'meal_preset%'")).rows).toEqual([]);
    sql.close();
  });
});
