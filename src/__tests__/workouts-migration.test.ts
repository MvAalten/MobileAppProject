import { validateMigrations } from '@/db/migrate';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const templatesMigration = MIGRATIONS.find((m) => m.name === 'workout_templates');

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

describe('migration 0003 (workout templates)', () => {
  it('is version 3, is the latest schema, and the list validates', () => {
    expect(templatesMigration?.version).toBe(3);
    expect(MIGRATIONS.map((m) => m.version)).toContain(3);
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('on a fresh database creates both tables with the expected columns and version 3', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 3);

    const templateColumns = (await sql.execute('PRAGMA table_info(workout_templates)')).rows.map((r) => r.name);
    expect(templateColumns).toEqual(['id', 'name', 'created_at', 'updated_at']);
    const listColumns = (await sql.execute('PRAGMA table_info(workout_template_exercises)')).rows.map(
      (r) => r.name,
    );
    expect(listColumns).toEqual(['template_id', 'position', 'exercise_id', 'target_sets']);

    const strict = await sql.execute(
      "SELECT name FROM pragma_table_list WHERE name IN ('workout_templates', 'workout_template_exercises') AND strict = 1",
    );
    expect(strict.rows.map((r) => r.name).sort()).toEqual(['workout_template_exercises', 'workout_templates']);

    expect(await userVersion(sql)).toBe(3);
    expect((await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n).toBe(EXERCISE_SEED.exercises.length);
    sql.close();
  });

  it('upgrades a version 2 database without touching the exercise library', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 2);
    expect(await userVersion(sql)).toBe(2);
    const before = (await sql.execute('SELECT id, name, archived FROM exercises ORDER BY id')).rows;

    await applyUpTo(sql, 3, 3);

    expect(await userVersion(sql)).toBe(3);
    expect((await sql.execute('SELECT id, name, archived FROM exercises ORDER BY id')).rows).toEqual(before);
    expect((await sql.execute('SELECT count(*) AS n FROM workout_templates')).rows[0]?.n).toBe(0);
    sql.close();
  });

  it('rolls back the tables and the version when a statement of the migration fails', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 2);
    let creates = 0;
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('CREATE TABLE workout_template_exercises')) {
          creates += 1;
          throw new Error('disk full');
        }
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async (tx) => {
        await templatesMigration!.up(failing);
        await tx.execute('PRAGMA user_version = 3');
      }),
    ).rejects.toThrow('disk full');

    expect(creates).toBe(1);
    expect(await userVersion(sql)).toBe(2);
    const tables = await sql.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'workout_template%'",
    );
    expect(tables.rows).toEqual([]);
    sql.close();
  });
});

describe('migration 0004 (workout logging)', () => {
  const logging = MIGRATIONS.find((m) => m.name === 'workout_logging');

  it('is version 4 and the list validates', () => {
    expect(logging?.version).toBe(4);
    expect(MIGRATIONS.map((m) => m.version)).toContain(4);
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('on a fresh database creates the three tables as STRICT with the expected columns, and version 4', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 4);

    const columns = async (table: string) => (await sql.execute(`PRAGMA table_info(${table})`)).rows.map((r) => r.name);
    expect(await columns('workouts')).toEqual(['id', 'started_at', 'finished_at', 'note', 'created_at']);
    expect(await columns('workout_exercises')).toEqual(['id', 'workout_id', 'position', 'exercise_id', 'created_at']);
    expect(await columns('workout_sets')).toEqual([
      'id',
      'workout_exercise_id',
      'position',
      'set_type',
      'reps',
      'weight_kg',
      'entered_weight',
      'entered_unit',
      'duration_seconds',
      'completed_at',
      'created_at',
    ]);

    const strict = await sql.execute(
      "SELECT name FROM pragma_table_list WHERE name IN ('workouts', 'workout_exercises', 'workout_sets') AND strict = 1",
    );
    expect(strict.rows.map((r) => r.name).sort()).toEqual(['workout_exercises', 'workout_sets', 'workouts']);

    expect(await userVersion(sql)).toBe(4);
    sql.close();
  });

  it('upgrades a version 3 database without touching templates or the exercise library', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 3);
    await sql.execute(
      "INSERT INTO workout_templates (id, name, created_at, updated_at) VALUES ('tpl-keep', 'Keep', '2026-03-01', '2026-03-01')",
    );
    const libraryBefore = (await sql.execute('SELECT id, name, archived FROM exercises ORDER BY id')).rows;

    await applyUpTo(sql, 4, 4);

    expect(await userVersion(sql)).toBe(4);
    expect((await sql.execute('SELECT id FROM workout_templates')).rows.map((r) => r.id)).toEqual(['tpl-keep']);
    expect((await sql.execute('SELECT id, name, archived FROM exercises ORDER BY id')).rows).toEqual(libraryBefore);
    sql.close();
  });

  it('rolls back the tables and the version when a statement of the migration fails', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 3);
    let creates = 0;
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('CREATE TABLE workout_sets')) {
          creates += 1;
          throw new Error('disk full');
        }
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async (tx) => {
        await logging!.up(failing);
        await tx.execute('PRAGMA user_version = 4');
      }),
    ).rejects.toThrow('disk full');

    expect(creates).toBe(1);
    expect(await userVersion(sql)).toBe(3);
    const tables = await sql.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('workouts', 'workout_exercises', 'workout_sets')",
    );
    expect(tables.rows).toEqual([]);
    sql.close();
  });

  it('the schema refuses a second set at the same position and an unknown set type', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 4);
    await sql.execute("INSERT INTO workouts (id, started_at, created_at) VALUES ('w', '2026-03-01', '2026-03-01')");
    await sql.execute(
      "INSERT INTO workout_exercises (id, workout_id, position, exercise_id, created_at) VALUES ('we', 'w', 0, '3_4_Sit-Up', '2026-03-01')",
    );
    await expect(
      sql.execute(
        "INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, completed_at, created_at) VALUES ('s1', 'we', 0, 'normal', 5, '2026-03-01', '2026-03-01')",
      ),
    ).rejects.toThrow(/CHECK constraint/);
    await sql.execute(
      "INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight, entered_unit, completed_at, created_at) VALUES ('s1', 'we', 0, 'normal', 5, 60, 60, 'kg', '2026-03-01', '2026-03-01')",
    );
    await expect(
      sql.execute(
        "INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight, entered_unit, completed_at, created_at) VALUES ('s2', 'we', 0, 'normal', 5, 60, 60, 'kg', '2026-03-01', '2026-03-01')",
      ),
    ).rejects.toThrow(/UNIQUE constraint/);
    sql.close();
  });
});

describe('migration 0005 (superset group)', () => {
  const supersets = MIGRATIONS.find((m) => m.name === 'superset_group');
  const ENTRY_COLUMNS = ['id', 'workout_id', 'position', 'exercise_id', 'created_at', 'superset_group'];

  it('is version 5, is the latest schema, and the list validates', () => {
    expect(supersets?.version).toBe(5);
    expect(LATEST_SCHEMA_VERSION).toBe(5);
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it('on a fresh database adds a nullable superset_group column, and version 5', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 5);

    const info = (await sql.execute('PRAGMA table_info(workout_exercises)')).rows;
    expect(info.map((r) => r.name)).toEqual(ENTRY_COLUMNS);
    const column = info.find((r) => r.name === 'superset_group');
    expect(column).toMatchObject({ type: 'INTEGER', notnull: 0, dflt_value: null });

    const strict = await sql.execute(
      "SELECT strict FROM pragma_table_list WHERE name = 'workout_exercises'",
    );
    expect(strict.rows[0]?.strict).toBe(1);

    await sql.execute("INSERT INTO workouts (id, started_at, created_at) VALUES ('w', '2026-03-01', '2026-03-01')");
    await sql.execute(
      "INSERT INTO workout_exercises (id, workout_id, position, exercise_id, created_at) VALUES ('we', 'w', 0, '3_4_Sit-Up', '2026-03-01')",
    );
    expect((await sql.execute("SELECT superset_group FROM workout_exercises WHERE id = 'we'")).rows[0]?.superset_group).toBeNull();
    await expect(
      sql.execute("UPDATE workout_exercises SET superset_group = 0 WHERE id = 'we'"),
    ).rejects.toThrow(/CHECK constraint/);
    await sql.execute("UPDATE workout_exercises SET superset_group = 1 WHERE id = 'we'");

    expect(await userVersion(sql)).toBe(5);
    sql.close();
  });

  it('upgrades a version 4 database: existing entries and sets are unchanged, and superset_group is NULL', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 4);
    await sql.execute("INSERT INTO workouts (id, started_at, created_at) VALUES ('w', '2026-03-01', '2026-03-01')");
    await sql.execute(
      "INSERT INTO workout_exercises (id, workout_id, position, exercise_id, created_at) VALUES ('we1', 'w', 0, '3_4_Sit-Up', '2026-03-01'), ('we2', 'w', 1, '3_4_Sit-Up', '2026-03-01')",
    );
    await sql.execute(
      "INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight, entered_unit, completed_at, created_at) VALUES ('s1', 'we1', 0, 'normal', 5, 60, 60, 'kg', '2026-03-01', '2026-03-01')",
    );
    const before = (await sql.execute('SELECT * FROM workout_sets ORDER BY id')).rows;

    await applyUpTo(sql, 5, 5);

    expect(await userVersion(sql)).toBe(5);
    expect(
      (await sql.execute('SELECT id, position, superset_group FROM workout_exercises ORDER BY id')).rows,
    ).toEqual([
      { id: 'we1', position: 0, superset_group: null },
      { id: 'we2', position: 1, superset_group: null },
    ]);
    expect((await sql.execute('SELECT * FROM workout_sets ORDER BY id')).rows).toEqual(before);
    sql.close();
  });

  it('rolls back the column and the version when the migration fails', async () => {
    const sql = openMemorySql();
    await applyUpTo(sql, 4);
    let alters = 0;
    const failing = {
      execute: async (text: string, params?: (string | number | null)[]) => {
        if (text.startsWith('ALTER TABLE workout_exercises ADD COLUMN superset_group')) {
          alters += 1;
          throw new Error('disk full');
        }
        return sql.execute(text, params);
      },
    };
    await expect(
      sql.transaction(async (tx) => {
        await supersets!.up(failing);
        await tx.execute('PRAGMA user_version = 5');
      }),
    ).rejects.toThrow('disk full');

    expect(alters).toBe(1);
    expect(await userVersion(sql)).toBe(4);
    const info = (await sql.execute('PRAGMA table_info(workout_exercises)')).rows.map((r) => r.name);
    expect(info).not.toContain('superset_group');
    sql.close();
  });
});
