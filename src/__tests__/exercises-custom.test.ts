import * as exercises from '@/exercises';
import { getExercise, listExercises, searchExercises } from '@/exercises';
import { insertExerciseSeed } from '@/exercises/seed';
import {
  archiveExercise,
  createCustomExercise,
  ExerciseInputError,
  ExerciseNotCustomError,
  ExerciseNotFoundError,
  unarchiveExercise,
  updateCustomExercise,
} from '@/exercises/write';
import * as write from '@/exercises/write';
import { deviceCrypto } from '@/platform';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// The write API takes its random bytes from the platform capability. The real module pulls in
// native code, so tests get a counter-based stand-in (unique ids, no Math.random).
jest.mock('@/platform', () => {
  let counter = 0;
  return {
    deviceCrypto: {
      randomBytes: jest.fn(async (count: number) => {
        counter += 1;
        const bytes = new Uint8Array(count);
        bytes.fill(counter);
        return bytes;
      }),
    },
  };
});

const CREATED = '2026-02-01T10:00:00.000Z';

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

const valid = {
  name: '  Landmine Press  ',
  category: 'strength',
  primaryMuscles: ['shoulders'],
  secondaryMuscles: ['triceps'],
  equipment: 'barbell',
  instructions: 'Brace.\nPress.',
};

describe('create and validate a custom exercise', () => {
  it('stores a custom row with trimmed name, source custom, not archived, and returns its id', async () => {
    const sql = await openLibrary();
    const id = await createCustomExercise(sql, valid, { now: CREATED });
    expect(id).toMatch(/^custom-[0-9a-f]{32}$/);
    expect(deviceCrypto.randomBytes).toHaveBeenCalledWith(16);
    expect(await getExercise(sql, id)).toEqual({
      id,
      name: 'Landmine Press',
      category: 'strength',
      primaryMuscles: ['shoulders'],
      secondaryMuscles: ['triceps'],
      equipment: 'barbell',
      instructions: 'Brace.\nPress.',
      source: 'custom',
      archived: false,
      createdAt: CREATED,
    });
    sql.close();
  });

  it('gives every new custom exercise a different id', async () => {
    const sql = await openLibrary();
    const a = await createCustomExercise(sql, valid, { now: CREATED });
    const b = await createCustomExercise(sql, valid, { now: CREATED });
    expect(a).not.toBe(b);
    sql.close();
  });

  it('accepts a free-text equipment value and optional instructions and secondary muscles', async () => {
    const sql = await openLibrary();
    const id = await createCustomExercise(
      sql,
      { name: 'Sled push', category: 'strongman', primaryMuscles: ['quadriceps'], equipment: 'Prowler sled' },
      { now: CREATED },
    );
    expect(await getExercise(sql, id)).toMatchObject({
      equipment: 'prowler sled',
      secondaryMuscles: [],
      instructions: '',
    });
    sql.close();
  });

  it('rejects an empty name, and a name of 81 characters, and accepts 80', async () => {
    const sql = await openLibrary();
    await expect(createCustomExercise(sql, { ...valid, name: '   ' })).rejects.toThrow(ExerciseInputError);
    await expect(createCustomExercise(sql, { ...valid, name: 'a'.repeat(81) })).rejects.toThrow(
      'at most 80 characters',
    );
    await expect(createCustomExercise(sql, { ...valid, name: 'a'.repeat(80) }, { now: CREATED })).resolves.toMatch(
      /^custom-/,
    );
    sql.close();
  });

  it('rejects a category that is not in the library', async () => {
    const sql = await openLibrary();
    await expect(createCustomExercise(sql, { ...valid, category: 'yoga' })).rejects.toThrow(
      'Category is not one of the library categories',
    );
    sql.close();
  });

  it('counts code points, not UTF-16 units: 41 emoji is a valid 41-character name', async () => {
    const sql = await openLibrary();
    await expect(createCustomExercise(sql, { ...valid, name: '😀'.repeat(41) }, { now: CREATED })).resolves.toMatch(
      /^custom-/,
    );
    await expect(createCustomExercise(sql, { ...valid, name: '😀'.repeat(81) })).rejects.toThrow('at most 80');
    sql.close();
  });

  it('accepts exactly 4000 instructions, and trims surrounding whitespace before counting', async () => {
    const sql = await openLibrary();
    await expect(createCustomExercise(sql, { ...valid, instructions: 'x'.repeat(4000) }, { now: CREATED })).resolves.toMatch(
      /^custom-/,
    );
    await expect(createCustomExercise(sql, { ...valid, instructions: `   ${'x'.repeat(3999)}   ` }, { now: CREATED })).resolves.toMatch(
      /^custom-/,
    );
    sql.close();
  });

  it('rejects a muscle listed as both primary and secondary', async () => {
    const sql = await openLibrary();
    await expect(
      createCustomExercise(sql, { ...valid, primaryMuscles: ['chest'], secondaryMuscles: ['chest'] }),
    ).rejects.toThrow('both primary and secondary');
    sql.close();
  });

  it('rejects instructions over 4000 characters', async () => {
    const sql = await openLibrary();
    await expect(createCustomExercise(sql, { ...valid, instructions: 'x'.repeat(4001) })).rejects.toThrow(
      'at most 4000',
    );
    sql.close();
  });

  it('requires at least one primary muscle and rejects an empty equipment value', async () => {
    const sql = await openLibrary();
    await expect(createCustomExercise(sql, { ...valid, primaryMuscles: [] })).rejects.toThrow('at least 1');
    await expect(createCustomExercise(sql, { ...valid, equipment: ' ' })).rejects.toThrow('must not be empty');
    sql.close();
  });
});

describe('update a custom exercise', () => {
  it('changes a custom row and leaves its source and archived flag alone', async () => {
    const sql = await openLibrary();
    const id = await createCustomExercise(sql, valid, { now: CREATED });
    await archiveExercise(sql, id);
    await updateCustomExercise(sql, id, { ...valid, name: 'Half Kneeling Press', equipment: 'dumbbell' });
    expect(await getExercise(sql, id)).toMatchObject({
      name: 'Half Kneeling Press',
      equipment: 'dumbbell',
      source: 'custom',
      archived: true,
      createdAt: CREATED,
    });
    sql.close();
  });

  it('refuses a row with a custom- id that the seed created (source is not custom)', async () => {
    const sql = await openLibrary();
    await sql.execute(
      "INSERT INTO exercises (id, name, category, primary_muscles, secondary_muscles, equipment, instructions, source, archived, created_at) VALUES ('custom-looking', 'Seeded look-alike', 'strength', '[\"chest\"]', '[]', 'barbell', '', 'free-exercise-db', 0, '2030-01-01T00:00:00.000Z')",
    );
    await expect(updateCustomExercise(sql, 'custom-looking', { ...valid, name: 'Renamed' })).rejects.toThrow(
      ExerciseNotCustomError,
    );
    expect((await getExercise(sql, 'custom-looking'))?.name).toBe('Seeded look-alike');
    sql.close();
  });

  it('refuses to change a seeded row, and leaves it as it was', async () => {
    const sql = await openLibrary();
    await expect(updateCustomExercise(sql, '3_4_Sit-Up', { ...valid, name: 'Renamed' })).rejects.toThrow(
      ExerciseNotCustomError,
    );
    expect((await getExercise(sql, '3_4_Sit-Up'))?.name).toBe('3/4 Sit-Up');
    sql.close();
  });

  it('reports an unknown id as not found', async () => {
    const sql = await openLibrary();
    await expect(updateCustomExercise(sql, 'custom-nope', valid)).rejects.toThrow(ExerciseNotFoundError);
    sql.close();
  });
});

describe('archive and unarchive', () => {
  it('archiving a custom exercise hides it from list and search, but getExercise still returns it', async () => {
    const sql = await openLibrary();
    const id = await createCustomExercise(sql, { ...valid, name: 'Quokka Hold Walk' }, { now: CREATED });
    expect((await listExercises(sql)).some((e) => e.id === id)).toBe(true);
    expect((await searchExercises(sql, 'quokka')).map((e) => e.id)).toEqual([id]);

    await archiveExercise(sql, id);
    expect((await listExercises(sql)).some((e) => e.id === id)).toBe(false);
    expect(await searchExercises(sql, 'quokka')).toEqual([]);
    expect(await getExercise(sql, id)).toMatchObject({ id, archived: true });
    sql.close();
  });

  it('unarchiving restores a custom exercise to list and search', async () => {
    const sql = await openLibrary();
    const id = await createCustomExercise(sql, { ...valid, name: 'Quokka Hold Walk' }, { now: CREATED });
    await archiveExercise(sql, id);
    await unarchiveExercise(sql, id);
    expect((await listExercises(sql)).some((e) => e.id === id)).toBe(true);
    expect((await searchExercises(sql, 'quokka')).map((e) => e.id)).toEqual([id]);
    expect((await getExercise(sql, id))?.archived).toBe(false);
    sql.close();
  });

  it('a seeded row can be archived and unarchived', async () => {
    const sql = await openLibrary();
    await archiveExercise(sql, '3_4_Sit-Up');
    expect((await listExercises(sql)).some((e) => e.id === '3_4_Sit-Up')).toBe(false);
    expect(await getExercise(sql, '3_4_Sit-Up')).toMatchObject({ archived: true, source: 'free-exercise-db' });
    await unarchiveExercise(sql, '3_4_Sit-Up');
    expect((await listExercises(sql)).some((e) => e.id === '3_4_Sit-Up')).toBe(true);
    expect((await getExercise(sql, '3_4_Sit-Up'))?.archived).toBe(false);
    sql.close();
  });

  it('reports an unknown id as not found, and never removes the row', async () => {
    const sql = await openLibrary();
    const before = (await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n;
    await expect(archiveExercise(sql, 'custom-missing')).rejects.toThrow(ExerciseNotFoundError);
    await archiveExercise(sql, '3_4_Sit-Up');
    expect((await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n).toBe(before);
    sql.close();
  });

  it('a seed re-run does not un-archive an archived exercise', async () => {
    const sql = await openLibrary();
    await archiveExercise(sql, '3_4_Sit-Up');
    await insertExerciseSeed(sql, '2030-01-01T00:00:00.000Z');
    expect(await getExercise(sql, '3_4_Sit-Up')).toMatchObject({ archived: true });
    sql.close();
  });
});

describe('no hard delete', () => {
  it('exports no delete, remove, drop or purge function from the write API or the barrel', () => {
    const destructive = /delete|remove|drop|purge|destroy|hard/i;
    const writeExports = Object.keys(write);
    const barrelExports = Object.keys(exercises);
    expect(writeExports.filter((name) => destructive.test(name))).toEqual([]);
    expect(barrelExports.filter((name) => destructive.test(name))).toEqual([]);
    // The write API is exactly these; a new export must be reviewed against the archive-only rule.
    expect(writeExports.filter((name) => /^[a-z]/.test(name)).sort()).toEqual(
      [
        'archiveExercise',
        'createCustomExercise',
        'newCustomExerciseId',
        'unarchiveExercise',
        'updateCustomExercise',
        'validateCustomExercise',
      ].sort(),
    );
  });
});
