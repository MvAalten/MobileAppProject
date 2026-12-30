import { MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  getWorkout,
  logSet,
  startWorkout,
  WorkoutExerciseNotFoundError,
  WorkoutInputError,
  WorkoutNotFoundError,
  type Workout,
} from '@/workouts/logging';
import { clearSuperset, listSupersetGroups, setSuperset } from '@/workouts/supersets';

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

const EX = EXERCISE_SEED.exercises.map((e) => e.id);

/** A workout with `count` entries (positions 0..count-1), each with one set, in order. */
async function workoutWith(sql: MemorySql, count: number): Promise<{ workout: string; entries: string[] }> {
  const workout = await startWorkout(sql, { now: NOW });
  const entries: string[] = [];
  for (let i = 0; i < count; i++) {
    const entry = await addExerciseToWorkout(sql, workout, EX[i % EX.length]!, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: i + 1, weight: 10, unit: 'kg' }, { now: NOW });
    entries.push(entry);
  }
  return { workout, entries };
}

/** The entry ids of a workout in position order, with their groups. */
async function layout(sql: MemorySql, workout: string) {
  const detail = (await getWorkout(sql, workout)) as Workout;
  return detail.exercises.map((e) => [e.id, e.position, e.supersetGroup]);
}

async function expectRefused(promise: Promise<unknown>, message: RegExp) {
  await expect(promise).rejects.toThrow(WorkoutInputError);
  await expect(promise).rejects.toThrow(message);
}

describe('setSuperset: grouping', () => {
  it('groups two consecutive entries and reports the group', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 3);

    const group = await setSuperset(sql, workout, [entries[0]!, entries[1]!]);

    expect(group).toBe(1);
    expect(await listSupersetGroups(sql, workout)).toEqual([
      { group: 1, workoutExerciseIds: [entries[0], entries[1]] },
    ]);
    expect(await layout(sql, workout)).toEqual([
      [entries[0], 0, 1],
      [entries[1], 1, 1],
      [entries[2], 2, null],
    ]);
    sql.close();
  });

  it('groups three entries, in the given order, at the position of the lowest one', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 5);

    // Given as C, B, D; they sit at 1, 2, 3, so the group takes 1..3 in the order given.
    const group = await setSuperset(sql, workout, [entries[2]!, entries[1]!, entries[3]!]);

    expect(group).toBe(1);
    expect(await layout(sql, workout)).toEqual([
      [entries[0], 0, null],
      [entries[2], 1, 1],
      [entries[1], 2, 1],
      [entries[3], 3, 1],
      [entries[4], 4, null],
    ]);
    expect(await listSupersetGroups(sql, workout)).toEqual([
      { group: 1, workoutExerciseIds: [entries[2], entries[1], entries[3]] },
    ]);
    sql.close();
  });

  it('keeps every set and every exercise when grouping', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 3);
    const before = await getWorkout(sql, workout);

    await setSuperset(sql, workout, [entries[1]!, entries[2]!]);

    const after = await getWorkout(sql, workout);
    expect(after?.exercises.map((e) => [e.id, e.exerciseId, e.name, e.sets])).toEqual(
      before?.exercises.map((e) => [e.id, e.exerciseId, e.name, e.sets]),
    );
    expect(after?.exercises.map((e) => e.sets.length)).toEqual([1, 1, 1]);
    sql.close();
  });

  it('refuses one entry, and seven entries, and changes nothing', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 7);
    const before = await layout(sql, workout);

    await expectRefused(setSuperset(sql, workout, [entries[0]!]), /2 to 6 exercises/);
    await expectRefused(setSuperset(sql, workout, entries), /2 to 6 exercises; this has 7/);

    expect(await layout(sql, workout)).toEqual(before);
    expect(await listSupersetGroups(sql, workout)).toEqual([]);
    sql.close();
  });

  it('accepts six entries and refuses the same entry named twice', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 6);

    await expectRefused(
      setSuperset(sql, workout, [entries[0]!, entries[0]!]),
      /cannot appear twice/,
    );
    expect(await setSuperset(sql, workout, entries)).toBe(1);
    expect((await listSupersetGroups(sql, workout))[0]?.workoutExerciseIds).toHaveLength(6);
    sql.close();
  });

  it('refuses entries from another workout and changes nothing', async () => {
    const sql = await openApp();
    const first = await workoutWith(sql, 2);
    const second = await workoutWith(sql, 2);
    const before = await layout(sql, first.workout);

    await expectRefused(
      setSuperset(sql, first.workout, [first.entries[0]!, second.entries[0]!]),
      /same workout/,
    );

    expect(await layout(sql, first.workout)).toEqual(before);
    expect(await listSupersetGroups(sql, second.workout)).toEqual([]);
    sql.close();
  });

  it('refuses an entry that is already in a group, and does not move it', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 4);
    await setSuperset(sql, workout, [entries[0]!, entries[1]!]);
    const before = await layout(sql, workout);

    await expectRefused(
      setSuperset(sql, workout, [entries[1]!, entries[2]!]),
      /already in a superset/,
    );

    expect(await layout(sql, workout)).toEqual(before);
    expect(await listSupersetGroups(sql, workout)).toEqual([
      { group: 1, workoutExerciseIds: [entries[0], entries[1]] },
    ]);
    sql.close();
  });

  it('refuses entries that are not consecutive, and changes nothing', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 4);
    const before = await layout(sql, workout);

    await expectRefused(
      setSuperset(sql, workout, [entries[0]!, entries[2]!]),
      /next to each other/,
    );
    await expectRefused(
      setSuperset(sql, workout, [entries[0]!, entries[1]!, entries[3]!]),
      /next to each other/,
    );

    expect(await layout(sql, workout)).toEqual(before);
    expect(await listSupersetGroups(sql, workout)).toEqual([]);
    sql.close();
  });

  it('refuses an unknown entry id', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 2);
    await expect(setSuperset(sql, workout, [entries[0]!, 'wrx-missing'])).rejects.toThrow(
      WorkoutExerciseNotFoundError,
    );
    await expect(setSuperset(sql, 'wrk-missing', entries)).rejects.toThrow(WorkoutNotFoundError);
    expect(await listSupersetGroups(sql, workout)).toEqual([]);
    sql.close();
  });
});

describe('clearSuperset', () => {
  it('removes the group from all its entries and keeps their sets and positions', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 3);
    await setSuperset(sql, workout, [entries[0]!, entries[1]!]);
    const before = await getWorkout(sql, workout);

    await clearSuperset(sql, workout, 1);

    const after = await getWorkout(sql, workout);
    expect(await listSupersetGroups(sql, workout)).toEqual([]);
    expect(after?.exercises.map((e) => [e.id, e.position, e.supersetGroup])).toEqual([
      [entries[0], 0, null],
      [entries[1], 1, null],
      [entries[2], 2, null],
    ]);
    expect(after?.exercises.map((e) => e.sets)).toEqual(before?.exercises.map((e) => e.sets));
    sql.close();
  });

  it('leaves other groups and the workout itself alone', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 4);
    await setSuperset(sql, workout, [entries[0]!, entries[1]!]);
    await setSuperset(sql, workout, [entries[2]!, entries[3]!]);

    await clearSuperset(sql, workout, 1);

    expect(await listSupersetGroups(sql, workout)).toEqual([
      { group: 2, workoutExerciseIds: [entries[2], entries[3]] },
    ]);
    expect((await getWorkout(sql, workout))?.exercises).toHaveLength(4);
    sql.close();
  });

  it('refuses an invalid group id and an unknown workout', async () => {
    const sql = await openApp();
    const { workout } = await workoutWith(sql, 1);
    await expect(clearSuperset(sql, workout, 0)).rejects.toThrow(WorkoutInputError);
    await expect(clearSuperset(sql, workout, 1.5)).rejects.toThrow(WorkoutInputError);
    await expect(clearSuperset(sql, 'wrk-missing', 1)).rejects.toThrow(WorkoutNotFoundError);
    sql.close();
  });
});

describe('group ids', () => {
  it('a second group in a workout gets the next id', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 4);
    expect(await setSuperset(sql, workout, [entries[0]!, entries[1]!])).toBe(1);
    expect(await setSuperset(sql, workout, [entries[2]!, entries[3]!])).toBe(2);

    expect(await listSupersetGroups(sql, workout)).toEqual([
      { group: 1, workoutExerciseIds: [entries[0], entries[1]] },
      { group: 2, workoutExerciseIds: [entries[2], entries[3]] },
    ]);
    sql.close();
  });

  it('after a clear, the next group takes MAX + 1 of the groups still present', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 6);
    await setSuperset(sql, workout, [entries[0]!, entries[1]!]);
    await setSuperset(sql, workout, [entries[2]!, entries[3]!]);
    await clearSuperset(sql, workout, 1);

    expect(await setSuperset(sql, workout, [entries[4]!, entries[5]!])).toBe(3);
    expect((await listSupersetGroups(sql, workout)).map((g) => g.group)).toEqual([2, 3]);
    sql.close();
  });

  it('group ids are per workout: another workout starts again at 1', async () => {
    const sql = await openApp();
    const first = await workoutWith(sql, 2);
    const second = await workoutWith(sql, 2);
    await setSuperset(sql, first.workout, first.entries);
    expect(await setSuperset(sql, second.workout, second.entries)).toBe(1);
    sql.close();
  });
});

describe('getWorkout shows the group', () => {
  it('each entry carries supersetGroup, null when it is in none, and nothing else changes', async () => {
    const sql = await openApp();
    const { workout, entries } = await workoutWith(sql, 3);
    const plain = await getWorkout(sql, workout);
    expect(plain?.exercises.every((e) => e.supersetGroup === null)).toBe(true);

    await setSuperset(sql, workout, [entries[1]!, entries[2]!]);

    const grouped = await getWorkout(sql, workout);
    expect(grouped?.exercises.map((e) => e.supersetGroup)).toEqual([null, 1, 1]);
    expect(grouped?.exercises.map((e) => ({ ...e, supersetGroup: undefined }))).toEqual(
      plain?.exercises.map((e) => ({ ...e, supersetGroup: undefined })),
    );
    sql.close();
  });
});
