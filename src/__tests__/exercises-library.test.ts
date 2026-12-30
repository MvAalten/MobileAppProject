import { getExercise, listExercises, searchExercises } from '@/exercises';
import { insertExerciseSeed } from '@/exercises/seed';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

async function openLibrary(): Promise<MemorySql> {
  const sql = openMemorySql();
  await sql.execute(
    `CREATE TABLE exercises (
       id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
       primary_muscles TEXT NOT NULL, secondary_muscles TEXT NOT NULL, equipment TEXT NOT NULL,
       instructions TEXT NOT NULL, source TEXT NOT NULL,
       archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
       created_at TEXT NOT NULL
     ) STRICT`,
  );
  await insertExerciseSeed(sql, '2026-01-01T00:00:00.000Z');
  return sql;
}

describe('exercise library read API', () => {
  it('lists non-archived exercises by name and leaves out archived ones', async () => {
    const sql = await openLibrary();
    await sql.execute("UPDATE exercises SET archived = 1 WHERE id = 'Clean'");
    const all = await listExercises(sql);
    expect(all.some((e) => e.id === 'Clean')).toBe(false);
    expect(all.length).toBe(896);
    const names = all.map((e) => e.name.toLowerCase());
    expect(names).toEqual([...names].sort());
    expect(all[0]).toMatchObject({ archived: false, source: 'free-exercise-db' });
    expect(Array.isArray(all[0]?.primaryMuscles)).toBe(true);
    sql.close();
  });

  it('searches by name ignoring case, and treats LIKE wildcards literally', async () => {
    const sql = await openLibrary();
    const hits = await searchExercises(sql, '  SIT-UP ');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((e) => e.name.toLowerCase().includes('sit-up'))).toBe(true);

    expect(await searchExercises(sql, '%')).toEqual([]);
    expect(await searchExercises(sql, '_')).toEqual([]);
    expect((await searchExercises(sql, '')).length).toBe(897);
    sql.close();
  });

  it('does not return archived exercises from search', async () => {
    const sql = await openLibrary();
    const [first] = await searchExercises(sql, 'sit-up');
    await sql.execute('UPDATE exercises SET archived = 1 WHERE id = ?', [first!.id]);
    const after = await searchExercises(sql, 'sit-up');
    expect(after.find((e) => e.id === first!.id)).toBeUndefined();
    sql.close();
  });

  it('gets one exercise by id, including an archived one flagged as archived', async () => {
    const sql = await openLibrary();
    const sit = await getExercise(sql, '3_4_Sit-Up');
    expect(sit).toMatchObject({
      id: '3_4_Sit-Up',
      name: '3/4 Sit-Up',
      primaryMuscles: ['abdominals'],
      secondaryMuscles: [],
      archived: false,
    });
    await sql.execute("UPDATE exercises SET archived = 1 WHERE id = '3_4_Sit-Up'");
    expect((await getExercise(sql, '3_4_Sit-Up'))?.archived).toBe(true);
    expect(await getExercise(sql, 'no-such-id')).toBeNull();
    sql.close();
  });
});
