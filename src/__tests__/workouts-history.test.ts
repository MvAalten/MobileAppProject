import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  getWorkout,
  logSet,
  startWorkout,
  WorkoutExerciseNotFoundError,
  WorkoutInputError,
  type SetInput,
} from '@/workouts/logging';
import { copyLastWorkoutSets, getLastSetsForExercise, prefillForNextSet } from '@/workouts/history';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// Same stand-in as workouts-logging.test.ts: counter-based ids, no native platform code.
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

const EARLY = '2026-03-01T10:00:00.000Z';
const MID = '2026-03-02T10:00:00.000Z';
const NOW = '2026-03-03T10:00:00.000Z';
const LATER = '2026-03-03T10:05:00.000Z';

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

const [EX_A, EX_B] = EXERCISE_SEED.exercises.map((e) => e.id) as [string, string];

/** A workout started at `startedAt`, with one entry for `exerciseId` created at `createdAt`, and the sets logged. */
async function workoutWith(
  sql: MemorySql,
  exerciseId: string,
  startedAt: string,
  createdAt: string,
  sets: SetInput[],
): Promise<{ workout: string; entry: string }> {
  const workout = await startWorkout(sql, { now: startedAt });
  const entry = await addExerciseToWorkout(sql, workout, exerciseId, { now: createdAt });
  for (const set of sets) await logSet(sql, entry, set, { now: createdAt });
  return { workout, entry };
}

const KG_NORMAL = (reps: number, weight: number): SetInput => ({ setType: 'normal', reps, weight, unit: 'kg' });

describe('no history', () => {
  it('returns an empty list, no suggestion, and copies nothing', async () => {
    const sql = await openApp();
    expect(await getLastSetsForExercise(sql, EX_A)).toEqual([]);
    expect(await prefillForNextSet(sql, EX_A)).toBeNull();

    const current = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, current, EX_A, { now: NOW });
    expect(await copyLastWorkoutSets(sql, entry, { excludeWorkoutId: current })).toBe(0);
    expect((await getWorkout(sql, current))?.exercises[0]?.sets).toEqual([]);
    sql.close();
  });

  it('an exercise that was only logged in the current workout has no history', async () => {
    const sql = await openApp();
    const { workout } = await workoutWith(sql, EX_A, NOW, NOW, [KG_NORMAL(5, 60)]);
    expect(await getLastSetsForExercise(sql, EX_A, { excludeWorkoutId: workout })).toEqual([]);
    expect(await prefillForNextSet(sql, EX_A, { excludeWorkoutId: workout })).toBeNull();
    sql.close();
  });
});

describe('which workout is the most recent', () => {
  it('the newest workout wins, not the exercise row created most recently', async () => {
    const sql = await openApp();
    // The newer workout's entry is created first; the older workout's entry is created later.
    await workoutWith(sql, EX_A, MID, EARLY, [KG_NORMAL(5, 60)]);
    await workoutWith(sql, EX_A, EARLY, LATER, [KG_NORMAL(8, 40)]);

    const sets = await getLastSetsForExercise(sql, EX_A);
    expect(sets.map((s) => s.reps)).toEqual([5]);
    expect((await prefillForNextSet(sql, EX_A))?.reps).toBe(5);
    sql.close();
  });

  it('the current workout is excluded when its id is passed', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    const { workout: current, entry } = await workoutWith(sql, EX_A, NOW, NOW, [KG_NORMAL(3, 30)]);

    expect((await getLastSetsForExercise(sql, EX_A)).map((s) => s.reps)).toEqual([3]);
    expect((await getLastSetsForExercise(sql, EX_A, { excludeWorkoutId: current })).map((s) => s.reps)).toEqual([8]);
    expect((await prefillForNextSet(sql, EX_A, { excludeWorkoutId: current }))?.reps).toBe(8);

    expect(await copyLastWorkoutSets(sql, entry, { excludeWorkoutId: current })).toBe(1);
    expect((await getWorkout(sql, current))?.exercises[0]?.sets.map((s) => s.reps)).toEqual([3, 8]);
    sql.close();
  });

  it('an empty entry in a newer workout is skipped, so older history still shows', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    await workoutWith(sql, EX_A, NOW, NOW, []);

    expect((await getLastSetsForExercise(sql, EX_A)).map((s) => s.reps)).toEqual([8]);
    expect((await prefillForNextSet(sql, EX_A))?.reps).toBe(8);
    sql.close();
  });

  it('the before option only counts workouts started earlier', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    await workoutWith(sql, EX_A, MID, MID, [KG_NORMAL(5, 60)]);
    expect((await getLastSetsForExercise(sql, EX_A, { before: MID })).map((s) => s.reps)).toEqual([8]);
    sql.close();
  });

  it('an archived exercise still has history', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_B, EARLY, EARLY, [KG_NORMAL(6, 25)]);
    await archiveExercise(sql, EX_B);
    expect((await getLastSetsForExercise(sql, EX_B)).map((s) => s.reps)).toEqual([6]);
    expect((await prefillForNextSet(sql, EX_B))?.reps).toBe(6);
    sql.close();
  });
});

describe('the sets of the last workout', () => {
  it('come back in position order with the stored fields', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'warmup', reps: 10, weight: 20, unit: 'kg' },
      { setType: 'normal', reps: 5, weight: 60, unit: 'kg' },
      { setType: 'timed', durationSeconds: 30 },
    ]);
    expect(await getLastSetsForExercise(sql, EX_A)).toEqual([
      { setType: 'warmup', reps: 10, weightKg: 20, enteredWeight: 20, enteredUnit: 'kg', durationSeconds: null },
      { setType: 'normal', reps: 5, weightKg: 60, enteredWeight: 60, enteredUnit: 'kg', durationSeconds: null },
      { setType: 'timed', reps: null, weightKg: null, enteredWeight: null, enteredUnit: null, durationSeconds: 30 },
    ]);
    sql.close();
  });
});

describe('the suggestion for the next set', () => {
  it('takes the set at the same position as the next set', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'warmup', reps: 10, weight: 20, unit: 'kg' },
      { setType: 'normal', reps: 5, weight: 60, unit: 'kg' },
      { setType: 'normal', reps: 3, weight: 70, unit: 'kg' },
    ]);
    expect(await prefillForNextSet(sql, EX_A, { nextPosition: 0 })).toEqual({
      setType: 'normal',
      reps: 5,
      enteredWeight: 60,
      enteredUnit: 'kg',
    });
    expect(await prefillForNextSet(sql, EX_A, { nextPosition: 1 })).toEqual({
      setType: 'normal',
      reps: 3,
      enteredWeight: 70,
      enteredUnit: 'kg',
    });
    sql.close();
  });

  it('takes the last set when the next position is past the end, and the first when none is given', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'warmup', reps: 10, weight: 20, unit: 'kg' },
      KG_NORMAL(3, 70),
    ]);
    expect((await prefillForNextSet(sql, EX_A, { nextPosition: 9 }))?.reps).toBe(3);
    expect((await prefillForNextSet(sql, EX_A))?.setType).toBe('normal');
    await expect(prefillForNextSet(sql, EX_A, { nextPosition: -1 })).rejects.toThrow(WorkoutInputError);
    sql.close();
  });

  it('skips a newer workout that has no normal, failure or amrap set for the exercise', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    await workoutWith(sql, EX_A, MID, MID, [{ setType: 'warmup', reps: 10, weight: 20, unit: 'kg' }]);
    expect((await prefillForNextSet(sql, EX_A))?.reps).toBe(8);
    expect((await getLastSetsForExercise(sql, EX_A)).map((s) => s.setType)).toEqual(['normal']);
    sql.close();
  });

  it('a warm-up at the same position is not suggested for a working set', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'warmup', reps: 10, weight: 20, unit: 'kg' },
      KG_NORMAL(8, 40),
    ]);
    const prefill = await prefillForNextSet(sql, EX_A, { nextPosition: 0 });
    expect(prefill?.setType).toBe('normal');
    expect(prefill?.reps).toBe(8);
    sql.close();
  });

  it('never invents a set type: the type is the one in the history', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'failure', reps: 6, weight: 80, unit: 'kg' },
      { setType: 'bodyweight', reps: 12 },
    ]);
    expect(await prefillForNextSet(sql, EX_A, { nextPosition: 0 })).toEqual({
      setType: 'failure',
      reps: 6,
      enteredWeight: 80,
      enteredUnit: 'kg',
    });
    // A bodyweight set is not a working set, so position 1 falls back to the last working set.
    expect(await prefillForNextSet(sql, EX_A, { nextPosition: 1 })).toEqual({
      setType: 'failure',
      reps: 6,
      enteredWeight: 80,
      enteredUnit: 'kg',
    });
    sql.close();
  });

  it('keeps the entered unit and value: lbs stays lbs', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [{ setType: 'normal', reps: 5, weight: 100, unit: 'lbs' }]);
    expect(await prefillForNextSet(sql, EX_A)).toEqual({
      setType: 'normal',
      reps: 5,
      enteredWeight: 100,
      enteredUnit: 'lbs',
    });
    sql.close();
  });
});

describe('same as last time (copyLastWorkoutSets)', () => {
  it('adds the sets of the last workout, in order, and returns the count', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'warmup', reps: 10, weight: 20, unit: 'kg' },
      KG_NORMAL(5, 60),
      { setType: 'amrap', reps: 9, weight: 50, unit: 'kg' },
    ]);
    const { workout, entry } = await workoutWith(sql, EX_A, NOW, NOW, []);

    expect(await copyLastWorkoutSets(sql, entry, { excludeWorkoutId: workout, now: LATER })).toBe(3);
    const copied = (await getWorkout(sql, workout))?.exercises[0]?.sets ?? [];
    expect(copied.map((s) => [s.position, s.setType, s.reps, s.weightKg, s.completedAt])).toEqual([
      [0, 'warmup', 10, 20, LATER],
      [1, 'normal', 5, 60, LATER],
      [2, 'amrap', 9, 50, LATER],
    ]);
    sql.close();
  });

  it('keeps the units: lbs are copied as lbs with the same entered value and kg', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [{ setType: 'normal', reps: 5, weight: 100, unit: 'lbs' }]);
    const { workout, entry } = await workoutWith(sql, EX_A, NOW, NOW, []);

    await copyLastWorkoutSets(sql, entry, { excludeWorkoutId: workout });
    expect((await getWorkout(sql, workout))?.exercises[0]?.sets[0]).toMatchObject({
      weightKg: 45.36,
      enteredWeight: 100,
      enteredUnit: 'lbs',
    });
    sql.close();
  });

  it('is all-or-nothing: a source set that fails validation adds nothing', async () => {
    const sql = await openApp();
    const { workout: old } = await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(5, 60)]);
    // A row the database accepts but the set rules refuse: an entered weight with three decimals.
    await sql.execute(
      `INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight,
                                 entered_unit, duration_seconds, completed_at, created_at)
       SELECT 'wrs-raw-bad', we.id, 1, 'normal', 5, 1.005, 1.005, 'kg', NULL, ?, ?
         FROM workout_exercises we WHERE we.workout_id = ?`,
      [EARLY, EARLY, old],
    );
    const { workout, entry } = await workoutWith(sql, EX_A, NOW, NOW, []);

    await expect(copyLastWorkoutSets(sql, entry, { excludeWorkoutId: workout })).rejects.toThrow(WorkoutInputError);
    expect((await getWorkout(sql, workout))?.exercises[0]?.sets).toEqual([]);
    sql.close();
  });

  it('copies from the workout before the current one, never from the entry itself', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    const { entry } = await workoutWith(sql, EX_A, NOW, NOW, [KG_NORMAL(3, 30)]);

    // No excludeWorkoutId: the entry's own workout is still not a source, so the older workout is copied.
    expect(await copyLastWorkoutSets(sql, entry)).toBe(1);
    sql.close();
  });

  it('skips a newer empty entry: the copy takes the last workout that has working sets', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    await workoutWith(sql, EX_A, MID, MID, []);
    const { workout, entry } = await workoutWith(sql, EX_A, NOW, NOW, []);

    expect(await copyLastWorkoutSets(sql, entry, { excludeWorkoutId: workout })).toBe(1);
    expect((await getWorkout(sql, workout))?.exercises[0]?.sets.map((s) => s.reps)).toEqual([8]);
    sql.close();
  });

  it('refuses an unknown workout exercise and writes nothing', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG_NORMAL(8, 40)]);
    await expect(copyLastWorkoutSets(sql, 'wrx-missing')).rejects.toThrow(WorkoutExerciseNotFoundError);
    sql.close();
  });
});
