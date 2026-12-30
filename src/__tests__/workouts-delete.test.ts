import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  getWorkout,
  listWorkouts,
  logSet,
  startWorkout,
  WorkoutInputError,
  WorkoutNotFoundError,
} from '@/workouts/logging';
import { getPersonalRecords } from '@/workouts/records';
import { setSuperset, listSupersetGroups } from '@/workouts/supersets';
import { deleteWorkout } from '@/workouts/workout-delete';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// Same stand-in as the other workout suites: the write API takes random bytes from the platform.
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
const EX = EXERCISE_SEED.exercises.map((e) => e.id);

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

/** A workout with `count` entries (exercise i % 5), each with one normal set of (i + 1) reps at 10 kg. */
async function workoutWith(sql: MemorySql, count: number): Promise<{ workout: string; entries: string[] }> {
  const workout = await startWorkout(sql, { now: NOW });
  const entries: string[] = [];
  for (let i = 0; i < count; i++) {
    const entry = await addExerciseToWorkout(sql, workout, EX[i % 5]!, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: i + 1, weight: 10, unit: 'kg' }, { now: NOW });
    entries.push(entry);
  }
  return { workout, entries };
}

/** Every row of the tables a workout delete can touch, sorted, to show what changed. */
async function snapshot(sql: MemorySql) {
  const tables = ['workouts', 'workout_exercises', 'workout_sets', 'exercises', 'workout_templates', 'workout_template_exercises'];
  const out: Record<string, unknown[]> = {};
  for (const table of tables) {
    out[table] = (await sql.execute(`SELECT * FROM ${table} ORDER BY rowid`)).rows;
  }
  return out;
}

async function countRows(sql: MemorySql, table: string): Promise<number> {
  return Number((await sql.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0]!.n);
}

const CONFIRMED = { confirm: true } as const;

describe('deleteWorkout: confirmation', () => {
  it.each([
    ['missing', undefined],
    ['false', false],
    ['yes', 'yes'],
    ['1', 1],
    ['null', null],
  ])('refuses confirm %s and changes nothing', async (_label, value) => {
    const sql = await openApp();
    const { workout } = await workoutWith(sql, 2);
    const before = await snapshot(sql);

    const options = value === undefined ? undefined : { confirm: value };
    await expect(deleteWorkout(sql, workout, options as never)).rejects.toThrow(WorkoutInputError);
    await expect(deleteWorkout(sql, workout, options as never)).rejects.toThrow(/confirmed/);

    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });
});

describe('deleteWorkout: removing a workout', () => {
  it('removes the workout with its entries and sets, and reports the counts', async () => {
    const sql = await openApp();
    const { workout } = await workoutWith(sql, 2);
    // A second set on the first entry, so the set count is more than the entry count.
    const first = (await getWorkout(sql, workout))!.exercises[0]!.id;
    await logSet(sql, first, { setType: 'warmup', reps: 5, weight: 5, unit: 'kg' }, { now: NOW });

    const result = await deleteWorkout(sql, workout, CONFIRMED);

    expect(result).toEqual({ workoutId: workout, exerciseEntriesDeleted: 2, setsDeleted: 3 });
    expect(await getWorkout(sql, workout)).toBeNull();
    expect(await countRows(sql, 'workouts')).toBe(0);
    expect(await countRows(sql, 'workout_exercises')).toBe(0);
    expect(await countRows(sql, 'workout_sets')).toBe(0);
    sql.close();
  });

  it('leaves the exercise rows as they were, archived ones included', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 2);
    await archiveExercise(sql, EX[1]!);
    const exercisesBefore = (await sql.execute('SELECT * FROM exercises ORDER BY id')).rows;

    await deleteWorkout(sql, workout, CONFIRMED);

    expect(await sql.execute('SELECT * FROM exercises ORDER BY id')).toEqual({ rows: exercisesBefore });
    const archived = (await sql.execute('SELECT archived FROM exercises WHERE id = ?', [EX[1]!])).rows[0];
    expect(archived?.archived).toBe(1);
    expect(entries).toHaveLength(2);
    sql.close();
  });

  it('does not touch another workout that uses the same exercise', async () => {
    const sql = await openApp();
    const keep = await workoutWith(sql, 2);
    const drop = await workoutWith(sql, 2);
    const keptBefore = await getWorkout(sql, keep.workout);

    await deleteWorkout(sql, drop.workout, CONFIRMED);

    expect(await getWorkout(sql, keep.workout)).toEqual(keptBefore);
    sql.close();
  });

  it('removes a superset group with its workout and leaves another workout group alone', async () => {
    const sql = await openApp();
    const drop = await workoutWith(sql, 3);
    const keep = await workoutWith(sql, 3);
    await setSuperset(sql, drop.workout, [drop.entries[0]!, drop.entries[1]!]);
    await setSuperset(sql, keep.workout, [keep.entries[1]!, keep.entries[2]!]);
    const keptGroups = await listSupersetGroups(sql, keep.workout);

    await deleteWorkout(sql, drop.workout, CONFIRMED);

    expect(await listSupersetGroups(sql, keep.workout)).toEqual(keptGroups);
    expect(await countRows(sql, 'workout_exercises')).toBe(3);
    sql.close();
  });

  it('refuses an unknown id and changes nothing', async () => {
    const sql = await openApp();
    await workoutWith(sql, 2);
    const before = await snapshot(sql);

    await expect(deleteWorkout(sql, 'wrk-missing', CONFIRMED)).rejects.toThrow(WorkoutNotFoundError);
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('a failure partway through leaves every row in place', async () => {
    const sql = await openApp();
    const { workout } = await workoutWith(sql, 2);
    const before = await snapshot(sql);

    // The sets are deleted first; failing on the entries delete must roll the sets back too.
    const original = sql.execute.bind(sql);
    const spy = jest.spyOn(sql, 'execute').mockImplementation(async (text, params) => {
      if (text.startsWith('DELETE FROM workout_exercises')) throw new Error('simulated write failure');
      return original(text, params);
    });

    await expect(deleteWorkout(sql, workout, CONFIRMED)).rejects.toThrow('simulated write failure');
    spy.mockRestore();

    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('records and history no longer include the deleted workout', async () => {
    const sql = await openApp();
    const drop = await workoutWith(sql, 1);
    const keep = await workoutWith(sql, 1);
    await logSet(sql, drop.entries[0]!, { setType: 'normal', reps: 5, weight: 200, unit: 'kg' }, { now: NOW });
    const withDrop = await getPersonalRecords(sql, EX[0]!);
    expect(withDrop.heaviest?.workoutId).toBe(drop.workout);

    await deleteWorkout(sql, drop.workout, CONFIRMED);

    const after = await getPersonalRecords(sql, EX[0]!);
    expect(after.heaviest?.workoutId).toBe(keep.workout);
    expect(after.heaviest?.weightKg).toBe(10);
    expect((await listWorkouts(sql)).map((w) => w.id)).toEqual([keep.workout]);
    sql.close();
  });
});
