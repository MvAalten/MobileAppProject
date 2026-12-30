import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import { copyWorkout } from '@/workouts/copy-workout';
import {
  addExerciseToWorkout,
  appendValidatedSet,
  finishWorkout,
  getWorkout,
  logSet,
  startWorkout,
  WorkoutInputError,
  WorkoutNotFoundError,
  type SetInput,
  type SetValues,
} from '@/workouts/logging';
import { setSuperset } from '@/workouts/supersets';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// Same stand-in as workouts-history.test.ts: counter-based ids, no native platform code.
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

const KG = (reps: number, weight: number): SetInput => ({ setType: 'normal', reps, weight, unit: 'kg' });

/** Adds one entry for `exerciseId` to `workout` and logs the sets on it. Returns the entry id. */
async function addEntry(
  sql: MemorySql,
  workout: string,
  exerciseId: string,
  sets: SetInput[],
  at: string,
): Promise<string> {
  const entry = await addExerciseToWorkout(sql, workout, exerciseId, { now: at });
  for (const set of sets) await logSet(sql, entry, set, { now: at });
  return entry;
}

async function count(sql: MemorySql, table: string): Promise<number> {
  const result = await sql.execute(`SELECT count(*) AS n FROM ${table}`);
  return Number(result.rows[0]?.n);
}

describe('copy workout (copyWorkout)', () => {
  it('copies every entry in order, with its sets in order and their values', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    await addEntry(sql, source, EX_B, [KG(5, 60), { setType: 'timed', durationSeconds: 30 }], EARLY);
    await addEntry(sql, source, EX_A, [{ setType: 'warmup', reps: 10, weight: 20, unit: 'kg' }, KG(8, 40)], EARLY);
    await addEntry(sql, source, EX_B, [KG(3, 70)], EARLY);

    const result = await copyWorkout(sql, source, { now: NOW });
    expect(result).toEqual({ workoutId: expect.any(String), exerciseCount: 3, setCount: 5 });

    const copy = await getWorkout(sql, result.workoutId);
    expect(copy?.exercises.map((e) => [e.position, e.exerciseId])).toEqual([
      [0, EX_B],
      [1, EX_A],
      [2, EX_B],
    ]);
    expect(copy?.exercises.map((e) => e.sets.map((s) => [s.position, s.setType, s.reps, s.weightKg]))).toEqual([
      [
        [0, 'normal', 5, 60],
        [1, 'timed', null, null],
      ],
      [
        [0, 'warmup', 10, 20],
        [1, 'normal', 8, 40],
      ],
      [[0, 'normal', 3, 70]],
    ]);
    expect(copy?.exercises[1]?.sets[0]).toMatchObject({ completedAt: NOW, createdAt: NOW });
    sql.close();
  });

  it('keeps the same exercise twice in one workout as two entries', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    await addEntry(sql, source, EX_A, [KG(5, 60)], EARLY);
    await addEntry(sql, source, EX_A, [KG(5, 62.5)], EARLY);

    const { workoutId } = await copyWorkout(sql, source, { now: NOW });
    const copy = await getWorkout(sql, workoutId);
    expect(copy?.exercises.map((e) => e.sets[0]?.weightKg)).toEqual([60, 62.5]);
    sql.close();
  });

  it('copies superset groups with new ids, numbered by first appearance, each group contiguous', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    const a = await addEntry(sql, source, EX_A, [KG(5, 60)], EARLY);
    const b = await addEntry(sql, source, EX_B, [KG(5, 60)], EARLY);
    const c = await addEntry(sql, source, EX_C, [KG(5, 20)], EARLY);
    const d = await addEntry(sql, source, EX_A, [KG(5, 20)], EARLY);
    // Group 1 is created first, on C and D (positions 2 and 3); group 2 on A and B (positions 0 and 1).
    expect(await setSuperset(sql, source, [c, d])).toBe(1);
    expect(await setSuperset(sql, source, [a, b])).toBe(2);
    const before = await getWorkout(sql, source);
    expect(before?.exercises.map((e) => e.supersetGroup)).toEqual([2, 2, 1, 1]);

    const { workoutId } = await copyWorkout(sql, source, { now: NOW });
    const copy = await getWorkout(sql, workoutId);
    // Source group 2 (A, B) becomes new group 1; source group 1 (C, D) becomes new group 2.
    expect(copy?.exercises.map((e) => e.supersetGroup)).toEqual([1, 1, 2, 2]);
    expect(copy?.exercises.map((e) => e.exerciseId)).toEqual([EX_A, EX_B, EX_C, EX_A]);

    // The source keeps its own groups.
    expect((await getWorkout(sql, source))?.exercises.map((e) => e.supersetGroup)).toEqual([2, 2, 1, 1]);
    sql.close();
  });

  it('copies an open workout with no superset as ungrouped', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    await addEntry(sql, source, EX_A, [KG(5, 60)], EARLY);
    const { workoutId } = await copyWorkout(sql, source, { now: NOW });
    expect((await getWorkout(sql, workoutId))?.exercises.map((e) => e.supersetGroup)).toEqual([null]);
    sql.close();
  });

  it('the copy is open and starts now, even when the source is finished', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY, note: 'legs' });
    await addEntry(sql, source, EX_A, [KG(5, 60)], EARLY);
    await finishWorkout(sql, source, { now: MID });

    const { workoutId } = await copyWorkout(sql, source, { now: NOW });
    const copy = await getWorkout(sql, workoutId);
    expect(copy).toMatchObject({ startedAt: NOW, finishedAt: null, note: null, createdAt: NOW });
    sql.close();
  });

  it('does not copy the source note, its start or finish times', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY, note: 'push day' });
    await addEntry(sql, source, EX_A, [KG(5, 60)], EARLY);
    await finishWorkout(sql, source, { now: MID });

    const { workoutId } = await copyWorkout(sql, source, { now: NOW });
    const copy = await getWorkout(sql, workoutId);
    expect(copy?.note).toBeNull();
    expect(copy?.startedAt).toBe(NOW);
    expect(copy?.finishedAt).toBeNull();
    expect(copy?.exercises[0]?.sets[0]?.completedAt).toBe(NOW);
    sql.close();
  });

  it('defaults the start to the current time when no now is given', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    const before = Date.now();
    const { workoutId } = await copyWorkout(sql, source);
    const startedAt = Date.parse((await getWorkout(sql, workoutId))!.startedAt);
    expect(startedAt).toBeGreaterThanOrEqual(before);
    expect(startedAt).toBeLessThanOrEqual(Date.now());
    sql.close();
  });

  it('leaves the source unchanged: same workout, entries, sets, counts and positions', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY, note: 'legs' });
    const a = await addEntry(sql, source, EX_A, [KG(5, 60), KG(4, 62.5)], EARLY);
    await addEntry(sql, source, EX_B, [KG(8, 40)], EARLY);
    await setSuperset(sql, source, [a, (await getWorkout(sql, source))!.exercises[1]!.id]);
    await finishWorkout(sql, source, { now: MID });

    const workoutsBefore = await count(sql, 'workouts');
    const before = await getWorkout(sql, source);
    await copyWorkout(sql, source, { now: NOW });

    expect(await count(sql, 'workouts')).toBe(workoutsBefore + 1);
    expect(await getWorkout(sql, source)).toEqual(before);
    sql.close();
  });

  it('copies an archived exercise as it is; the exercise is not changed', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    await addEntry(sql, source, EX_B, [KG(6, 25)], EARLY);
    await archiveExercise(sql, EX_B);

    const { workoutId, exerciseCount } = await copyWorkout(sql, source, { now: NOW });
    expect(exerciseCount).toBe(1);
    const copy = await getWorkout(sql, workoutId);
    expect(copy?.exercises[0]).toMatchObject({ exerciseId: EX_B, archived: true });
    expect(copy?.exercises[0]?.sets[0]).toMatchObject({ reps: 6, weightKg: 25 });
    sql.close();
  });

  it('carries kg and lbs over: the same entered value and unit, with kg derived as for a typed set', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    await addEntry(
      sql,
      source,
      EX_A,
      [
        { setType: 'normal', reps: 5, weight: 100, unit: 'lbs' },
        { setType: 'normal', reps: 5, weight: 60.5, unit: 'kg' },
      ],
      EARLY,
    );

    const { workoutId } = await copyWorkout(sql, source, { now: NOW });
    const sets = (await getWorkout(sql, workoutId))!.exercises[0]!.sets;
    expect(sets.map((s) => [s.enteredWeight, s.enteredUnit, s.weightKg])).toEqual([
      [100, 'lbs', 45.36],
      [60.5, 'kg', 60.5],
    ]);
    sql.close();
  });

  it('is all-or-nothing: a source set that fails validation leaves no workout, entry or set behind', async () => {
    const sql = await openApp();
    const source = await startWorkout(sql, { now: EARLY });
    const entry = await addEntry(sql, source, EX_A, [KG(5, 60)], EARLY);
    // A row the database accepts but the set rules refuse: an entered weight with three decimals.
    const bad: SetValues = {
      setType: 'normal',
      reps: 5,
      weightKg: 2.345,
      enteredWeight: 2.345,
      enteredUnit: 'kg',
      durationSeconds: null,
    };
    await appendValidatedSet(sql, entry, bad, 'wrs-raw-bad', EARLY);

    const workouts = await count(sql, 'workouts');
    const entries = await count(sql, 'workout_exercises');
    const sets = await count(sql, 'workout_sets');

    await expect(copyWorkout(sql, source, { now: NOW })).rejects.toThrow(WorkoutInputError);
    expect(await count(sql, 'workouts')).toBe(workouts);
    expect(await count(sql, 'workout_exercises')).toBe(entries);
    expect(await count(sql, 'workout_sets')).toBe(sets);
    sql.close();
  });

  it('a missing source id throws WorkoutNotFoundError and writes nothing', async () => {
    const sql = await openApp();
    const workouts = await count(sql, 'workouts');
    await expect(copyWorkout(sql, 'wrk-missing')).rejects.toThrow(WorkoutNotFoundError);
    expect(await count(sql, 'workouts')).toBe(workouts);
    sql.close();
  });
});
