import { validateMigrations } from '@/db/migrate';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const foodsMigration = MIGRATIONS.find((m) => m.name === 'custom_foods');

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

describe('migration 0006 (custom foods)', () => {
  it('is version 6, is the latest schema, and the list validates', () => {
    expect(foodsMigration?.version).toBe(6);
    expect(LATEST_SCHEMA_VERSION).toBe(6);
    expect(LATEST_SCHEMA_VERSION).toBe(Math.max(...MIGRATIONS.map((m) => m.version)));
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('on a fresh database creates a STRICT table with the expected columns and a barcode index, and version 6', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 6);

    const columns = (await sql.execute('PRAGMA table_info(custom_foods)')).rows.map((r) => ({
      name: r.name,
      type: r.type,
      notnull: r.notnull,
      default: r.dflt_value,
    }));
    expect(columns).toEqual([
      { name: 'id', type: 'TEXT', notnull: 1, default: null },
      { name: 'name', type: 'TEXT', notnull: 1, default: null },
      { name: 'barcode', type: 'TEXT', notnull: 0, default: null },
      { name: 'kcal', type: 'REAL', notnull: 0, default: null },
      { name: 'protein_g', type: 'REAL', notnull: 0, default: null },
      { name: 'carbs_g', type: 'REAL', notnull: 0, default: null },
      { name: 'fat_g', type: 'REAL', notnull: 0, default: null },
      { name: 'fibre_g', type: 'REAL', notnull: 0, default: null },
      { name: 'archived', type: 'INTEGER', notnull: 1, default: '0' },
      { name: 'created_at', type: 'TEXT', notnull: 1, default: null },
      { name: 'updated_at', type: 'TEXT', notnull: 1, default: null },
    ]);

    const strict = await sql.execute("SELECT strict FROM pragma_table_list WHERE name = 'custom_foods'");
    expect(strict.rows).toEqual([{ strict: 1 }]);

    const indexes = (await sql.execute("PRAGMA index_list(custom_foods)")).rows;
    const barcodeIndex = indexes.find((r) => r.name === 'custom_foods_barcode');
    expect(barcodeIndex).toMatchObject({ unique: 1, partial: 1 });

    expect(await userVersion(sql)).toBe(6);
    expect((await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n).toBe(EXERCISE_SEED.exercises.length);
    sql.close();
  });

  it('enforces the table CHECKs: name length, barcode shape, archived flag', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 6);
    let row = 0;
    const insert = (name: string, barcode: string | null, archived = 0) => {
      row += 1;
      return sql.execute(
        'INSERT INTO custom_foods (id, name, barcode, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [`cf-${row}`, name, barcode, archived, '2026', '2026'],
      );
    };
    await expect(insert('', null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('a'.repeat(81), null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('a'.repeat(80), null, 2)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('ok', '123')).rejects.toThrow(/CHECK constraint/);
    await expect(insert('ok', '1234567890123A')).rejects.toThrow(/CHECK constraint/);
    await expect(insert('ok', '05449000000996')).resolves.toBeDefined();
    await expect(insert('ok', null)).resolves.toBeDefined();
    await expect(insert('ok', null)).resolves.toBeDefined();
    sql.close();
  });

  it('upgrades a version 5 database: existing exercises, templates and logs are unchanged', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 5);
    await sql.execute(
      "INSERT INTO workouts (id, started_at, created_at) VALUES ('w', '2026-03-01', '2026-03-01')",
    );
    await sql.execute(
      "INSERT INTO workout_templates (id, name, created_at, updated_at) VALUES ('tpl-keep', 'Keep', '2026-03-01', '2026-03-01')",
    );
    const exercisesBefore = (await sql.execute('SELECT * FROM exercises ORDER BY id')).rows;
    const workoutsBefore = (await sql.execute('SELECT * FROM workouts ORDER BY id')).rows;

    await applyUpTo(sql, 6, 6);

    expect(await userVersion(sql)).toBe(6);
    expect((await sql.execute('SELECT * FROM exercises ORDER BY id')).rows).toEqual(exercisesBefore);
    expect((await sql.execute('SELECT * FROM workouts ORDER BY id')).rows).toEqual(workoutsBefore);
    expect((await sql.execute('SELECT id FROM workout_templates')).rows.map((r) => r.id)).toEqual(['tpl-keep']);
    expect((await sql.execute('SELECT count(*) AS n FROM custom_foods')).rows[0]?.n).toBe(0);
    sql.close();
  });

  it('rolls back the table, the index and the version when a statement of the migration fails', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 5);
    let indexes = 0;
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('CREATE UNIQUE INDEX custom_foods_barcode')) {
          indexes += 1;
          throw new Error('disk full');
        }
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async (tx) => {
        await foodsMigration!.up(failing);
        await tx.execute('PRAGMA user_version = 6');
      }),
    ).rejects.toThrow('disk full');

    expect(indexes).toBe(1);
    expect(await userVersion(sql)).toBe(5);
    const tables = await sql.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'custom_foods'");
    expect(tables.rows).toEqual([]);
    sql.close();
  });
});
