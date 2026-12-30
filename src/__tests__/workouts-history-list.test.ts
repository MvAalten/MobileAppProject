import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  finishWorkout,
  logSet,
  startWorkout,
  WorkoutInputError,
  type SetInput,
} from '@/workouts/logging';
import { listWorkoutHistory } from '@/workouts/workout-list';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// Same stand-in as the other workout tests: counter-based ids, no native platform code.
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
const NAME_A = EXERCISE_SEED.exercises[0]!.name;
const NAME_B = EXERCISE_SEED.exercises[1]!.name;
const KG = (reps: number, weight: number): SetInput => ({ setType: 'normal', reps, weight, unit: 'kg' });

/**
 * A workout with its own start and creation times (the start time is set after the row is written, so the
 * two can differ), with one entry per exercise and the given sets in the first entry.
 */
async function workoutAt(
  sql: MemorySql,
  options: { startedAt: string; createdAt: string; exercises?: string[]; sets?: SetInput[] },
): Promise<string> {
  const id = await startWorkout(sql, { now: options.createdAt });
  await sql.execute('UPDATE workouts SET started_at = ? WHERE id = ?', [options.startedAt, id]);
  const entries: string[] = [];
  for (const exerciseId of options.exercises ?? []) {
    entries.push(await addExerciseToWorkout(sql, id, exerciseId, { now: options.createdAt }));
  }
  for (const set of options.sets ?? []) {
    await logSet(sql, entries[0]!, set, { now: options.createdAt });
  }
  return id;
}

describe('order', () => {
  it('lists newest first by started_at', async () => {
    const sql = await openApp();
    const old = await workoutAt(sql, { startedAt: '2026-03-01T10:00:00.000Z', createdAt: '2026-03-01T10:00:00.000Z' });
    const new_ = await workoutAt(sql, { startedAt: '2026-03-03T10:00:00.000Z', createdAt: '2026-03-03T10:00:00.000Z' });
    const mid = await workoutAt(sql, { startedAt: '2026-03-02T10:00:00.000Z', createdAt: '2026-03-02T10:00:00.000Z' });

    const page = await listWorkoutHistory(sql);
    expect(page.workouts.map((w) => w.id)).toEqual([new_, mid, old]);
    expect(page.nextOffset).toBeNull();
    sql.close();
  });

  it('breaks a tie on started_at by created_at (newest first), then by id (larger first)', async () => {
    const sql = await openApp();
    const start = '2026-03-01T10:00:00.000Z';
    const earlyCreated = await workoutAt(sql, { startedAt: start, createdAt: '2026-03-01T09:00:00.000Z' });
    const lateCreated = await workoutAt(sql, { startedAt: start, createdAt: '2026-03-01T09:30:00.000Z' });
    // Same started_at and created_at: the larger id comes first.
    const sameA = await workoutAt(sql, { startedAt: start, createdAt: '2026-03-01T09:45:00.000Z' });
    const sameB = await workoutAt(sql, { startedAt: start, createdAt: '2026-03-01T09:45:00.000Z' });
    const [smallerId, largerId] = [sameA, sameB].sort();

    const ids = (await listWorkoutHistory(sql)).workouts.map((w) => w.id);
    expect(ids).toEqual([largerId, smallerId, lateCreated, earlyCreated]);
    sql.close();
  });

  it('compares started_at as an instant, so +01:00 and Z forms of the same moment tie', async () => {
    const sql = await openApp();
    // 11:00 at +01:00 is 10:00 UTC, the same instant as the Z form below.
    const offsetForm = await workoutAt(sql, {
      startedAt: '2026-03-01T11:00:00+01:00',
      createdAt: '2026-03-01T09:00:00.000Z',
    });
    const zForm = await workoutAt(sql, { startedAt: '2026-03-01T10:00:00Z', createdAt: '2026-03-01T09:30:00.000Z' });
    const later = await workoutAt(sql, { startedAt: '2026-03-01T10:30:00.000Z', createdAt: '2026-03-01T09:00:00.000Z' });

    const ids = (await listWorkoutHistory(sql)).workouts.map((w) => w.id);
    expect(ids).toEqual([later, zForm, offsetForm]);
    sql.close();
  });
});

describe('paging', () => {
  it('pages with limit and offset, and nextOffset is null after the last row', async () => {
    const sql = await openApp();
    const ids: string[] = [];
    for (let day = 1; day <= 5; day += 1) {
      const at = `2026-03-0${day}T10:00:00.000Z`;
      ids.unshift(await workoutAt(sql, { startedAt: at, createdAt: at }));
    }

    const first = await listWorkoutHistory(sql, { limit: 2 });
    expect(first.workouts.map((w) => w.id)).toEqual(ids.slice(0, 2));
    expect(first.nextOffset).toBe(2);

    const second = await listWorkoutHistory(sql, { limit: 2, offset: first.nextOffset! });
    expect(second.workouts.map((w) => w.id)).toEqual(ids.slice(2, 4));
    expect(second.nextOffset).toBe(4);

    const last = await listWorkoutHistory(sql, { limit: 2, offset: second.nextOffset! });
    expect(last.workouts.map((w) => w.id)).toEqual(ids.slice(4));
    expect(last.nextOffset).toBeNull();

    const past = await listWorkoutHistory(sql, { limit: 2, offset: 10 });
    expect(past).toEqual({ workouts: [], nextOffset: null });
    sql.close();
  });

  it('a page that ends exactly at the last row has nextOffset null', async () => {
    const sql = await openApp();
    await workoutAt(sql, { startedAt: '2026-03-01T10:00:00.000Z', createdAt: '2026-03-01T10:00:00.000Z' });
    await workoutAt(sql, { startedAt: '2026-03-02T10:00:00.000Z', createdAt: '2026-03-02T10:00:00.000Z' });
    const page = await listWorkoutHistory(sql, { limit: 2 });
    expect(page.workouts).toHaveLength(2);
    expect(page.nextOffset).toBeNull();
    sql.close();
  });

  it('defaults to 20 per page', async () => {
    const sql = await openApp();
    for (let i = 0; i < 21; i += 1) {
      const at = new Date(Date.UTC(2026, 2, 1, 10) + i * 60_000).toISOString();
      await workoutAt(sql, { startedAt: at, createdAt: at });
    }
    const page = await listWorkoutHistory(sql);
    expect(page.workouts).toHaveLength(20);
    expect(page.nextOffset).toBe(20);
    sql.close();
  });

  it.each([0, 101, 1.5, -1, Number.NaN, '5' as unknown as number])('refuses limit %p', async (limit) => {
    const sql = await openApp();
    await expect(listWorkoutHistory(sql, { limit })).rejects.toThrow(WorkoutInputError);
    sql.close();
  });

  it.each([-1, 1.5, Number.NaN, '0' as unknown as number])('refuses offset %p', async (offset) => {
    const sql = await openApp();
    await expect(listWorkoutHistory(sql, { offset })).rejects.toThrow(WorkoutInputError);
    sql.close();
  });

  it('accepts the bounds 1 and 100', async () => {
    const sql = await openApp();
    await expect(listWorkoutHistory(sql, { limit: 1 })).resolves.toEqual({ workouts: [], nextOffset: null });
    await expect(listWorkoutHistory(sql, { limit: 100 })).resolves.toEqual({ workouts: [], nextOffset: null });
    sql.close();
  });
});

describe('from and to', () => {
  async function seed(sql: MemorySql) {
    const at10 = await workoutAt(sql, { startedAt: '2026-03-01T10:00:00.000Z', createdAt: '2026-03-01T10:00:00.000Z' });
    const at11 = await workoutAt(sql, { startedAt: '2026-03-01T11:00:00Z', createdAt: '2026-03-01T11:00:00Z' });
    const at1230 = await workoutAt(sql, {
      startedAt: '2026-03-01T12:30:00.000Z',
      createdAt: '2026-03-01T12:30:00.000Z',
    });
    return { at10, at11, at1230 };
  }

  it('reads from and to as instants, so a +01:00 cut-off equals the Z form of the same moment', async () => {
    const sql = await openApp();
    const { at10, at11, at1230 } = await seed(sql);

    // 11:00 at +01:00 is 10:00 UTC: the workout at 10:00Z is included, the one at 11:00Z is too.
    const fromOffset = await listWorkoutHistory(sql, { from: '2026-03-01T11:00:00+01:00' });
    expect(fromOffset.workouts.map((w) => w.id)).toEqual([at1230, at11, at10]);

    const fromZ = await listWorkoutHistory(sql, { from: '2026-03-01T10:00:00Z' });
    expect(fromZ.workouts.map((w) => w.id)).toEqual([at1230, at11, at10]);

    const fromLater = await listWorkoutHistory(sql, { from: '2026-03-01T11:00:00Z' });
    expect(fromLater.workouts.map((w) => w.id)).toEqual([at1230, at11]);

    const toOffset = await listWorkoutHistory(sql, { to: '2026-03-01T11:00:00+01:00' });
    expect(toOffset.workouts.map((w) => w.id)).toEqual([at10]);

    const window = await listWorkoutHistory(sql, { from: '2026-03-01T11:00:00Z', to: '2026-03-01T12:30:00.000Z' });
    expect(window.workouts.map((w) => w.id)).toEqual([at1230, at11]);
    sql.close();
  });

  it('compares a stored +01:00 started_at as the instant it names', async () => {
    const sql = await openApp();
    // 11:30 at +01:00 is 10:30 UTC.
    const offsetStored = await workoutAt(sql, {
      startedAt: '2026-03-01T11:30:00+01:00',
      createdAt: '2026-03-01T10:30:00.000Z',
    });
    const zStored = await workoutAt(sql, { startedAt: '2026-03-01T10:45:00.000Z', createdAt: '2026-03-01T10:45:00.000Z' });

    const page = await listWorkoutHistory(sql, { from: '2026-03-01T10:40:00Z', to: '2026-03-01T10:50:00Z' });
    expect(page.workouts.map((w) => w.id)).toEqual([zStored]);
    const before = await listWorkoutHistory(sql, { to: '2026-03-01T10:40:00Z' });
    expect(before.workouts.map((w) => w.id)).toEqual([offsetStored]);
    sql.close();
  });

  it.each([
    ['a calendar-invalid from', { from: '2026-02-31T10:00:00Z' }],
    ['a calendar-invalid to', { to: '2026-02-31T10:00:00Z' }],
    ['a date without a time', { from: '2026-03-01' }],
    ['a timestamp without an offset', { from: '2026-03-01T10:00:00' }],
    ['a non-string', { from: 1772359200000 as unknown as string }],
  ])('refuses %s', async (_label, options) => {
    const sql = await openApp();
    await expect(listWorkoutHistory(sql, options)).rejects.toThrow(WorkoutInputError);
    sql.close();
  });
});

describe('contents', () => {
  it('lists exercise names from the exercises table and flags archived ones', async () => {
    const sql = await openApp();
    const id = await workoutAt(sql, {
      startedAt: '2026-03-01T10:00:00.000Z',
      createdAt: '2026-03-01T10:00:00.000Z',
      exercises: [EX_A, EX_B],
      sets: [KG(5, 60), KG(5, 60)],
    });
    await archiveExercise(sql, EX_B);

    const [item] = (await listWorkoutHistory(sql)).workouts;
    expect(item).toMatchObject({
      id,
      exerciseCount: 2,
      setCount: 2,
      exercises: [
        { name: NAME_A, archived: false },
        { name: NAME_B, archived: true },
      ],
    });
    sql.close();
  });

  it('shows the current name of an exercise, not one copied into the workout', async () => {
    const sql = await openApp();
    await workoutAt(sql, {
      startedAt: '2026-03-01T10:00:00.000Z',
      createdAt: '2026-03-01T10:00:00.000Z',
      exercises: [EX_A],
    });
    await sql.execute('UPDATE exercises SET name = ? WHERE id = ?', ['Renamed lift', EX_A]);
    const [item] = (await listWorkoutHistory(sql)).workouts;
    expect(item?.exercises).toEqual([{ name: 'Renamed lift', archived: false }]);
    sql.close();
  });

  it('gives finishedAt null for an open workout, the note, and the counts across all entries', async () => {
    const sql = await openApp();
    const open = await startWorkout(sql, { now: '2026-03-02T10:00:00.000Z', note: '  legs  ' });
    const done = await workoutAt(sql, {
      startedAt: '2026-03-01T10:00:00.000Z',
      createdAt: '2026-03-01T10:00:00.000Z',
      exercises: [EX_A],
      sets: [KG(5, 60), KG(3, 70), KG(1, 80)],
    });
    await finishWorkout(sql, done, { now: '2026-03-01T11:00:00.000Z' });

    const page = await listWorkoutHistory(sql);
    const openItem = page.workouts.find((w) => w.id === open);
    const doneItem = page.workouts.find((w) => w.id === done);
    expect(openItem).toMatchObject({ finishedAt: null, note: 'legs', exerciseCount: 0, setCount: 0, exercises: [] });
    expect(doneItem).toMatchObject({
      finishedAt: '2026-03-01T11:00:00.000Z',
      note: null,
      exerciseCount: 1,
      setCount: 3,
    });
    sql.close();
  });

  it('returns an empty page with nextOffset null when there are no workouts', async () => {
    const sql = await openApp();
    expect(await listWorkoutHistory(sql)).toEqual({ workouts: [], nextOffset: null });
    sql.close();
  });
});
