import { EXERCISE_SEED, insertExerciseSeed, type ExerciseSeedRow } from '@/exercises/seed';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

const CREATED = '2026-01-01T00:00:00.000Z';
const TOTAL = EXERCISE_SEED.exercises.length;

function createTable(sql: MemorySql): Promise<{ rows: unknown[] }> {
  // The same table as migration 0002; migrations are tested in exercises-migration.test.ts.
  return sql.execute(
    `CREATE TABLE exercises (
       id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
       primary_muscles TEXT NOT NULL, secondary_muscles TEXT NOT NULL, equipment TEXT NOT NULL,
       instructions TEXT NOT NULL, source TEXT NOT NULL,
       archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
       created_at TEXT NOT NULL
     ) STRICT`,
  );
}

async function count(sql: MemorySql): Promise<number> {
  const result = await sql.execute('SELECT count(*) AS n FROM exercises');
  return Number(result.rows[0]?.n);
}

describe('bundled exercise seed', () => {
  it('has unique ids, names, categories and equipment, and records its source', () => {
    const ids = new Set(EXERCISE_SEED.exercises.map((e) => e.id));
    expect(ids.size).toBe(TOTAL);
    for (const e of EXERCISE_SEED.exercises) {
      expect(e.name.trim()).not.toBe('');
      expect(e.category.trim()).not.toBe('');
      expect(e.equipment.trim()).not.toBe('');
      expect(e.primaryMuscles.length).toBeGreaterThan(0);
    }
    expect(EXERCISE_SEED.license).toBe('Unlicense');
    expect(EXERCISE_SEED.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('insertExerciseSeed', () => {
  it('inserts the whole library once', async () => {
    const sql = openMemorySql();
    await createTable(sql);
    await insertExerciseSeed(sql, CREATED);
    expect(await count(sql)).toBe(TOTAL);

    const row = (await sql.execute("SELECT * FROM exercises WHERE id = '3_4_Sit-Up'")).rows[0];
    expect(row).toMatchObject({
      name: '3/4 Sit-Up',
      category: 'strength',
      primary_muscles: '["abdominals"]',
      secondary_muscles: '[]',
      equipment: 'body only',
      source: 'free-exercise-db',
      archived: 0,
      created_at: CREATED,
    });
    sql.close();
  });

  it('adds nothing when run again', async () => {
    const sql = openMemorySql();
    await createTable(sql);
    await insertExerciseSeed(sql, CREATED);
    await insertExerciseSeed(sql, '2030-01-01T00:00:00.000Z');
    expect(await count(sql)).toBe(TOTAL);
    const created = await sql.execute("SELECT created_at FROM exercises WHERE id = '3_4_Sit-Up'");
    expect(created.rows[0]?.created_at).toBe(CREATED);
    sql.close();
  });

  it('keeps an archived row archived and does not overwrite it', async () => {
    const sql = openMemorySql();
    await createTable(sql);
    await insertExerciseSeed(sql, CREATED);
    await sql.execute("UPDATE exercises SET archived = 1, name = 'My renamed sit-up' WHERE id = '3_4_Sit-Up'");

    const changed: ExerciseSeedRow[] = [
      { ...EXERCISE_SEED.exercises[0]!, name: 'Changed in a new library', category: 'stretching' },
    ];
    await insertExerciseSeed(sql, CREATED, changed);

    const row = (await sql.execute("SELECT name, archived, category FROM exercises WHERE id = '3_4_Sit-Up'")).rows[0];
    expect(row).toEqual({ name: 'My renamed sit-up', archived: 1, category: 'strength' });
    expect(await count(sql)).toBe(TOTAL);
    sql.close();
  });

  it('throws on a constraint failure instead of skipping the row', async () => {
    const sql = openMemorySql();
    await createTable(sql);
    const broken: ExerciseSeedRow[] = [{ ...EXERCISE_SEED.exercises[0]!, name: null as unknown as string }];
    await expect(insertExerciseSeed(sql, CREATED, broken)).rejects.toThrow();
    expect(await count(sql)).toBe(0);
    sql.close();
  });

  it('rejects an archived value other than 0 or 1', async () => {
    const sql = openMemorySql();
    await createTable(sql);
    await insertExerciseSeed(sql, CREATED);
    await expect(sql.execute("UPDATE exercises SET archived = 2 WHERE id = '3_4_Sit-Up'")).rejects.toThrow();
    sql.close();
  });
});
