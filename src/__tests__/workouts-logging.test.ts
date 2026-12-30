import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  deleteSet,
  finishWorkout,
  getWorkout,
  listWorkouts,
  logSet,
  SET_RULES,
  SET_TYPES,
  SetNotFoundError,
  startWorkout,
  toKilograms,
  updateSet,
  validateNote,
  WorkoutExerciseNotFoundError,
  WorkoutInputError,
  WorkoutNotFoundError,
  type SetInput,
} from '@/workouts/logging';
import { deviceCrypto } from '@/platform';
import * as logging from '@/workouts/logging';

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

// migrate.ts imports the real native module for its default file functions; not used here.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const NOW = '2026-03-01T10:00:00.000Z';
const LATER = '2026-03-01T10:05:00.000Z';
const LATEST = '2026-03-01T10:09:00.000Z';

/** A real database with every migration applied (library seeded), as the app would have it. */
async function openApp(): Promise<MemorySql> {
  const sql = openMemorySql();
  for (const migration of MIGRATIONS) {
    await sql.transaction(async (tx) => {
      await migration.up(tx);
      await tx.execute(`PRAGMA user_version = ${migration.version}`);
    });
  }
  return sql;
}

const [EX_A, EX_B, EX_C] = EXERCISE_SEED.exercises.map((e) => e.id) as [string, string, string];
const NAME_A = EXERCISE_SEED.exercises[0]!.name;
const NAME_B = EXERCISE_SEED.exercises[1]!.name;

/** Rows of `workout_sets` as plain objects, sorted by id, to show what a write did and did not touch. */
async function allSets(sql: MemorySql) {
  return (await sql.execute('SELECT * FROM workout_sets ORDER BY id')).rows;
}

async function expectInputError(promise: Promise<unknown>, message: string) {
  await expect(promise).rejects.toThrow(WorkoutInputError);
  await expect(promise).rejects.toThrow(message);
}

describe('set types and their fields', () => {
  it('has exactly the seven set types, spelled as the schema stores them', () => {
    expect([...SET_TYPES]).toEqual(['normal', 'warmup', 'dropset', 'failure', 'bodyweight', 'timed', 'amrap']);
  });

  it.each([
    ['normal', { reps: 5, weight: 60, unit: 'kg' }],
    ['warmup', { reps: 10, weight: 20, unit: 'kg' }],
    ['dropset', { reps: 8, weight: 40, unit: 'kg' }],
    ['failure', { reps: 6, weight: 80, unit: 'kg' }],
    ['amrap', { reps: 12, weight: 50, unit: 'kg' }],
    ['bodyweight', { reps: 15 }],
    ['bodyweight', { reps: 15, weight: 10, unit: 'kg' }],
    ['timed', { durationSeconds: 45 }],
    ['timed', { durationSeconds: 45, weight: 5, unit: 'lbs' }],
  ] as const)('accepts a valid %s set %j', async (setType, fields) => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const id = await logSet(sql, entry, { setType, ...fields } as SetInput, { now: NOW });
    const set = (await getWorkout(sql, workout))?.exercises[0]?.sets[0];
    expect(set?.id).toBe(id);
    expect(set?.setType).toBe(setType);
    sql.close();
  });

  it.each([
    ['normal', { reps: 5 }, 'Weight is required'],
    ['normal', { weight: 60, unit: 'kg' }, 'Reps is required'],
    ['normal', { reps: 5, weight: 60, unit: 'kg', durationSeconds: 30 }, 'Duration is not used'],
    ['warmup', { weight: 20, unit: 'kg' }, 'Reps is required'],
    ['dropset', { reps: 8 }, 'Weight is required'],
    ['failure', { reps: 6, weight: 80, unit: 'kg', durationSeconds: 3 }, 'Duration is not used'],
    ['amrap', { weight: 50, unit: 'kg' }, 'Reps is required'],
    ['bodyweight', { weight: 10, unit: 'kg' }, 'Reps is required'],
    ['bodyweight', { reps: 10, durationSeconds: 30 }, 'Duration is not used'],
    ['timed', { reps: 10, durationSeconds: 30 }, 'Reps is not used'],
    ['timed', { weight: 5, unit: 'kg' }, 'Duration is required'],
  ] as const)('refuses a %s set with the wrong fields %j (%s)', async (setType, fields, message) => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await expectInputError(logSet(sql, entry, { setType, ...fields } as SetInput, { now: NOW }), message);
    expect((await getWorkout(sql, workout))?.exercises[0]?.sets).toEqual([]);
    sql.close();
  });

  it('refuses a set type that is not one of the seven, and a non-object set', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await expectInputError(
      logSet(sql, entry, { setType: 'Normal', reps: 5, weight: 60, unit: 'kg' } as unknown as SetInput),
      'Set type must be one of the seven',
    );
    await expectInputError(
      logSet(sql, entry, 'normal' as unknown as SetInput),
      'A set must be an object',
    );
    sql.close();
  });

  it('the rule table covers every set type', () => {
    expect(Object.keys(SET_RULES).sort()).toEqual([...SET_TYPES].sort());
  });

  it('the database refuses a set that breaks its type, even without the app code', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const insert = (type: string, reps: number | null, weight: number | null, unit: string | null, secs: number | null) =>
      sql.execute(
        `INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight, entered_unit, duration_seconds, completed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`raw-${type}-${reps}-${weight}-${secs}`, entry, 0, type, reps, weight, weight, unit, secs, NOW, NOW],
      );
    await expect(insert('normal', 5, null, null, null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('timed', 5, null, null, 30)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('bodyweight', null, null, null, null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('squat', 5, 60, 'kg', null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('normal', 5, 60, null, null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('normal', 5, 60, 'stone', null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('normal', 1001, 60, 'kg', null)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('timed', null, null, null, 86401)).rejects.toThrow(/CHECK constraint/);
    await expect(insert('normal', 5, 60, 'kg', null)).resolves.toBeDefined();
    sql.close();
  });
});

describe('reps, weight and duration bounds', () => {
  async function setup() {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    return { sql, entry };
  }

  it('reps: whole numbers 0 to 1000 are accepted', async () => {
    const { sql, entry } = await setup();
    for (const reps of [0, 1, 1000]) {
      await expect(logSet(sql, entry, { setType: 'normal', reps, weight: 10, unit: 'kg' }, { now: NOW })).resolves.toBeDefined();
    }
    sql.close();
  });

  it.each([-1, 1001, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5'])('reps: %p is refused', async (reps) => {
    const { sql, entry } = await setup();
    await expectInputError(
      logSet(sql, entry, { setType: 'normal', reps: reps as number, weight: 10, unit: 'kg' }, { now: NOW }),
      'Reps must be a whole number from 0 to 1000',
    );
    sql.close();
  });

  it('weight: float noise is stored rounded (0.1 + 0.2 becomes 0.3), and 1.000000001 is refused', async () => {
    const { sql, entry } = await setup();
    const set = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 0.1 + 0.2, unit: 'kg' }, { now: NOW });
    const row = (await sql.execute('SELECT entered_weight FROM workout_sets WHERE id = ?', [set])).rows[0];
    expect(row?.entered_weight).toBe(0.3);
    await expectInputError(
      logSet(sql, entry, { setType: 'normal', reps: 5, weight: 1.000000001, unit: 'kg' }, { now: NOW }),
      'Weight must be a number from 0 to 1000 with at most 2 decimals',
    );
    sql.close();
  });

  it('weight: 0 to 1000 with at most 2 decimals is accepted, the rest is refused', async () => {
    const { sql, entry } = await setup();
    for (const weight of [0, 0.01, 2.5, 99.99, 1000]) {
      await expect(logSet(sql, entry, { setType: 'normal', reps: 5, weight, unit: 'kg' }, { now: NOW })).resolves.toBeDefined();
    }
    for (const weight of [-0.5, 1000.01, 1.005, 0.001, Number.NaN, '60']) {
      await expectInputError(
        logSet(sql, entry, { setType: 'normal', reps: 5, weight: weight as number, unit: 'kg' }, { now: NOW }),
        'Weight must be a number from 0 to 1000 with at most 2 decimals',
      );
    }
    sql.close();
  });

  it('duration: whole seconds 0 to 86400 are accepted, the rest is refused', async () => {
    const { sql, entry } = await setup();
    for (const durationSeconds of [0, 86400]) {
      await expect(logSet(sql, entry, { setType: 'timed', durationSeconds }, { now: NOW })).resolves.toBeDefined();
    }
    for (const durationSeconds of [-1, 86401, 1.5, Number.NaN]) {
      await expectInputError(
        logSet(sql, entry, { setType: 'timed', durationSeconds }, { now: NOW }),
        'Duration must be a whole number of seconds from 0 to 86400',
      );
    }
    sql.close();
  });

  it('an empty value is only allowed where the type allows it', async () => {
    const { sql, entry } = await setup();
    await expectInputError(
      logSet(sql, entry, { setType: 'normal', reps: null, weight: 10, unit: 'kg' }, { now: NOW }),
      'Reps is required',
    );
    await expect(
      logSet(sql, entry, { setType: 'bodyweight', reps: 10, weight: null, unit: null }, { now: NOW }),
    ).resolves.toBeDefined();
    sql.close();
  });

  it('a weight without a unit, or a unit without a weight, is refused', async () => {
    const { sql, entry } = await setup();
    await expectInputError(
      logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60 } as SetInput, { now: NOW }),
      'A weight needs a unit',
    );
    await expectInputError(
      logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'stone' } as unknown as SetInput, { now: NOW }),
      'A weight needs a unit',
    );
    await expectInputError(
      logSet(sql, entry, { setType: 'bodyweight', reps: 5, unit: 'kg' }, { now: NOW }),
      'A unit is only given together with a weight',
    );
    sql.close();
  });
});

describe('units: stored in kg, entered value kept', () => {
  it('kg is stored as entered, with the unit kept', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 62.5, unit: 'kg' }, { now: NOW });
    const set = (await getWorkout(sql, workout))?.exercises[0]?.sets[0];
    expect(set).toMatchObject({ weightKg: 62.5, enteredWeight: 62.5, enteredUnit: 'kg', reps: 5 });
    sql.close();
  });

  it('lbs are converted to kg for storage, and the entered value and unit are kept', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 100, unit: 'lbs' }, { now: NOW });
    const set = (await getWorkout(sql, workout))?.exercises[0]?.sets[0];
    expect(set).toMatchObject({ weightKg: 45.36, enteredWeight: 100, enteredUnit: 'lbs' });
    sql.close();
  });

  it('the kg conversion rounds to 0.01 and never turns a positive weight into 0', () => {
    expect(toKilograms(100, 'lbs')).toBe(45.36);
    expect(toKilograms(1, 'lbs')).toBe(0.45);
    expect(toKilograms(2.2, 'lbs')).toBe(1);
    expect(toKilograms(0.01, 'lbs')).toBe(0.01);
    expect(toKilograms(0, 'lbs')).toBe(0);
    expect(toKilograms(1000, 'lbs')).toBe(453.59);
    expect(toKilograms(7.5, 'kg')).toBe(7.5);
  });

  it('a bodyweight set with no weight has no weight, no unit and no entered value', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, entry, { setType: 'bodyweight', reps: 12 }, { now: NOW });
    expect((await getWorkout(sql, workout))?.exercises[0]?.sets[0]).toMatchObject({
      setType: 'bodyweight',
      reps: 12,
      weightKg: null,
      enteredWeight: null,
      enteredUnit: null,
      durationSeconds: null,
    });
    sql.close();
  });
});

describe('logging a set', () => {
  it('saves each set on its own, with the next position and the time it was logged', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });

    const first = await logSet(sql, entry, { setType: 'warmup', reps: 10, weight: 20, unit: 'kg' }, { now: NOW });
    const second = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: LATER });

    const sets = (await getWorkout(sql, workout))?.exercises[0]?.sets ?? [];
    expect(sets.map((s) => [s.id, s.position, s.setType, s.completedAt])).toEqual([
      [first, 0, 'warmup', NOW],
      [second, 1, 'normal', LATER],
    ]);
    expect(sets[0]?.createdAt).toBe(NOW);
    sql.close();
  });

  it('saving one set does not touch the other sets', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    const before = await allSets(sql);

    await logSet(sql, entry, { setType: 'dropset', reps: 8, weight: 40, unit: 'kg' }, { now: LATER });

    const after = await allSets(sql);
    expect(after).toHaveLength(before.length + 1);
    for (const row of before) {
      expect(after.find((r) => r.id === row.id)).toEqual(row);
    }
    sql.close();
  });

  it('refuses an unknown workout exercise and writes nothing', async () => {
    const sql = await openApp();
    await expect(
      logSet(sql, 'wrx-missing', { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW }),
    ).rejects.toThrow(WorkoutExerciseNotFoundError);
    expect(await allSets(sql)).toEqual([]);
    sql.close();
  });
});

describe('updating and deleting one set', () => {
  it('updateSet changes the values and the type of one set, keeping its position and time', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const id = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });

    await updateSet(sql, id, { setType: 'failure', reps: 7, weight: 100, unit: 'lbs' });

    expect((await getWorkout(sql, workout))?.exercises[0]?.sets[0]).toMatchObject({
      id,
      position: 0,
      setType: 'failure',
      reps: 7,
      weightKg: 45.36,
      enteredWeight: 100,
      enteredUnit: 'lbs',
      completedAt: NOW,
    });
    sql.close();
  });

  it('updateSet with an invalid value changes nothing', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const id = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    const before = await allSets(sql);

    await expectInputError(updateSet(sql, id, { setType: 'timed', reps: 5, durationSeconds: 30 }), 'Reps is not used');
    expect(await allSets(sql)).toEqual(before);
    sql.close();
  });

  it('updateSet refuses an unknown set id', async () => {
    const sql = await openApp();
    await expect(updateSet(sql, 'wrs-missing', { setType: 'amrap', reps: 3, weight: 50, unit: 'kg' })).rejects.toThrow(
      SetNotFoundError,
    );
    sql.close();
  });

  it('updateSet changes only its own set', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const keep = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    const change = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    const before = (await allSets(sql)).find((r) => r.id === keep);

    await updateSet(sql, change, { setType: 'normal', reps: 9, weight: 70, unit: 'kg' });

    expect((await allSets(sql)).find((r) => r.id === keep)).toEqual(before);
    sql.close();
  });

  it('deleteSet removes one set and no other row', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const gone = await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    const keep = await logSet(sql, entry, { setType: 'normal', reps: 6, weight: 60, unit: 'kg' }, { now: NOW });
    const keepBefore = (await allSets(sql)).find((r) => r.id === keep);

    await deleteSet(sql, gone);

    expect((await allSets(sql)).map((r) => r.id)).toEqual([keep]);
    expect((await allSets(sql)).find((r) => r.id === keep)).toEqual(keepBefore);
    const detail = await getWorkout(sql, workout);
    expect(detail?.exercises[0]?.sets.map((s) => s.id)).toEqual([keep]);
    expect(detail?.exercises).toHaveLength(1);
    expect(await listWorkouts(sql)).toHaveLength(1);
    sql.close();
  });

  it('deleteSet refuses an unknown set id', async () => {
    const sql = await openApp();
    await expect(deleteSet(sql, 'wrs-missing')).rejects.toThrow(SetNotFoundError);
    sql.close();
  });
});

describe('workouts, exercises and reading them back', () => {
  it('startWorkout returns an id, and the workout is listed and readable while it is open', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW, note: '  Felt strong  ' });
    expect(id).toMatch(/^wrk-[0-9a-f]{32}$/);
    expect(deviceCrypto.randomBytes).toHaveBeenCalledWith(16);

    expect(await getWorkout(sql, id)).toEqual({
      id,
      startedAt: NOW,
      finishedAt: null,
      note: 'Felt strong',
      createdAt: NOW,
      exercises: [],
    });
    expect(await listWorkouts(sql)).toEqual([
      { id, startedAt: NOW, finishedAt: null, note: 'Felt strong', createdAt: NOW, exerciseCount: 0 },
    ]);
    sql.close();
  });

  it('an unfinished workout is readable, with the sets saved so far', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, id, EX_A, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: LATER });
    const reread = await getWorkout(sql, id);
    expect(reread?.finishedAt).toBeNull();
    expect(reread?.exercises[0]?.sets).toHaveLength(1);
    sql.close();
  });

  it('finishWorkout sets finished_at once and leaves a finished workout alone', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await finishWorkout(sql, id, { now: LATER });
    await finishWorkout(sql, id, { now: LATEST });
    expect((await getWorkout(sql, id))?.finishedAt).toBe(LATER);
    await expect(finishWorkout(sql, 'wrk-missing')).rejects.toThrow(WorkoutNotFoundError);
    sql.close();
  });

  it('the same exercise may appear twice in one workout, each with its own sets', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const first = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const other = await addExerciseToWorkout(sql, workout, EX_B, { now: NOW });
    const second = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, first, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    await logSet(sql, second, { setType: 'normal', reps: 8, weight: 40, unit: 'kg' }, { now: NOW });
    await logSet(sql, second, { setType: 'normal', reps: 7, weight: 40, unit: 'kg' }, { now: NOW });

    const detail = await getWorkout(sql, workout);
    expect(detail?.exercises.map((e) => [e.id, e.position, e.exerciseId, e.name])).toEqual([
      [first, 0, EX_A, NAME_A],
      [other, 1, EX_B, NAME_B],
      [second, 2, EX_A, NAME_A],
    ]);
    expect(detail?.exercises.map((e) => e.sets.map((s) => s.reps))).toEqual([[5], [], [8, 7]]);
    sql.close();
  });

  it('exercises and sets are read in position order, whatever the insert order', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const a = await addExerciseToWorkout(sql, workout, EX_C, { now: NOW });
    const b = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, b, { setType: 'normal', reps: 1, weight: 10, unit: 'kg' }, { now: NOW });
    await logSet(sql, a, { setType: 'normal', reps: 2, weight: 10, unit: 'kg' }, { now: NOW });
    await logSet(sql, a, { setType: 'normal', reps: 3, weight: 10, unit: 'kg' }, { now: NOW });
    const detail = await getWorkout(sql, workout);
    expect(detail?.exercises.map((e) => e.id)).toEqual([a, b]);
    expect(detail?.exercises[0]?.sets.map((s) => [s.position, s.reps])).toEqual([
      [0, 2],
      [1, 3],
    ]);
    sql.close();
  });

  it('an archived exercise is still shown in the workout, marked archived, with its name', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_B, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: NOW });
    await archiveExercise(sql, EX_B);

    const detail = await getWorkout(sql, workout);
    expect(detail?.exercises[0]).toMatchObject({ exerciseId: EX_B, name: NAME_B, archived: true });
    expect(detail?.exercises[0]?.sets).toHaveLength(1);
    sql.close();
  });

  it('an exercise must exist to be added, but an archived one is allowed', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    await expect(addExerciseToWorkout(sql, workout, 'custom-missing', { now: NOW })).rejects.toThrow(
      /No exercise with id/,
    );
    await archiveExercise(sql, EX_C);
    await expect(addExerciseToWorkout(sql, workout, EX_C, { now: NOW })).resolves.toMatch(/^wrx-/);
    await expect(addExerciseToWorkout(sql, 'wrk-missing', EX_A, { now: NOW })).rejects.toThrow(WorkoutNotFoundError);
    expect((await getWorkout(sql, workout))?.exercises).toHaveLength(1);
    sql.close();
  });

  it('listWorkouts is newest first, includes open and finished workouts, and carries no sets', async () => {
    const sql = await openApp();
    const older = await startWorkout(sql, { now: '2026-03-01T08:00:00.000Z' });
    const newer = await startWorkout(sql, { now: '2026-03-02T08:00:00.000Z' });
    const entry = await addExerciseToWorkout(sql, newer, EX_A, { now: '2026-03-02T08:00:00.000Z' });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 60, unit: 'kg' }, { now: '2026-03-02T08:01:00.000Z' });
    await finishWorkout(sql, older, { now: '2026-03-01T09:00:00.000Z' });

    const list = await listWorkouts(sql);
    expect(list.map((w) => w.id)).toEqual([newer, older]);
    expect(list[0]).toEqual({
      id: newer,
      startedAt: '2026-03-02T08:00:00.000Z',
      finishedAt: null,
      note: null,
      createdAt: '2026-03-02T08:00:00.000Z',
      exerciseCount: 1,
    });
    expect(list[1]?.finishedAt).toBe('2026-03-01T09:00:00.000Z');
    for (const summary of list) expect(Object.keys(summary)).not.toContain('exercises');
    sql.close();
  });

  it('getWorkout returns null for an unknown id', async () => {
    const sql = await openApp();
    expect(await getWorkout(sql, 'wrk-missing')).toBeNull();
    sql.close();
  });
});

describe('notes', () => {
  it('trims a note, treats an empty one as no note, and refuses more than 500 characters', async () => {
    expect(validateNote(undefined)).toBeNull();
    expect(validateNote('   ')).toBeNull();
    expect(validateNote(' ok ')).toBe('ok');
    expect(validateNote('a'.repeat(500))).toHaveLength(500);
    expect(() => validateNote('a'.repeat(501))).toThrow('at most 500 characters');
    expect(() => validateNote('😀'.repeat(501))).toThrow('at most 500 characters');
    expect(() => validateNote('x\u0000y')).toThrow(WorkoutInputError);
    expect(() => validateNote(42)).toThrow('Note must be text');
  });

  it('the database refuses a note over 500 characters', async () => {
    const sql = await openApp();
    await expect(
      sql.execute('INSERT INTO workouts (id, started_at, finished_at, note, created_at) VALUES (?, ?, NULL, ?, ?)', [
        'wrk-long',
        NOW,
        'a'.repeat(501),
        NOW,
      ]),
    ).rejects.toThrow(/CHECK constraint/);
    sql.close();
  });
});

describe('no hard delete except one set', () => {
  it('the write API exports exactly one delete, and it deletes a set', () => {
    const destructive = Object.keys(logging).filter((name) => /delete|remove|drop|purge|destroy/i.test(name));
    expect(destructive).toEqual(['deleteSet']);
  });
});
