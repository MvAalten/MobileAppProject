import { MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  finishWorkout,
  getWorkout,
  logSet,
  startWorkout,
  updateSet,
  WorkoutInputError,
  WorkoutNotFoundError,
  type SetInput,
} from '@/workouts/logging';
import { editWorkout } from '@/workouts/workout-edit';
import { setSuperset } from '@/workouts/supersets';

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

const NOW = '2026-03-01T10:00:00.000Z';
const LATER = '2026-03-01T10:05:00.000Z';
const END = '2026-03-01T11:00:00.000Z';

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
const KG = (reps: number, weight: number): SetInput => ({ setType: 'normal', reps, weight, unit: 'kg' });

async function workoutRow(sql: MemorySql, id: string) {
  return (await sql.execute('SELECT * FROM workouts WHERE id = ?', [id])).rows[0];
}

/** Every row of the workout tables, in a fixed order, to show what a write did and did not touch. */
async function snapshot(sql: MemorySql) {
  const [workouts, entries, sets] = await Promise.all([
    sql.execute('SELECT * FROM workouts ORDER BY id'),
    sql.execute('SELECT * FROM workout_exercises ORDER BY id'),
    sql.execute('SELECT * FROM workout_sets ORDER BY id'),
  ]);
  return { workouts: workouts.rows, entries: entries.rows, sets: sets.rows };
}

async function expectInputError(promise: Promise<unknown>, message: string) {
  await expect(promise).rejects.toThrow(WorkoutInputError);
  await expect(promise).rejects.toThrow(message);
}

describe('editWorkout: note', () => {
  it('trims the note and stores it; other fields stay as they were', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await editWorkout(sql, id, { note: '  leg day  ' });
    expect(await workoutRow(sql, id)).toMatchObject({ note: 'leg day', started_at: NOW, finished_at: null });
    sql.close();
  });

  it('accepts 500 characters (code points) and refuses 501', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const fiveHundred = '\u{1F600}'.repeat(500);
    await editWorkout(sql, id, { note: fiveHundred });
    expect((await workoutRow(sql, id))?.note).toBe(fiveHundred);

    const before = await snapshot(sql);
    await expectInputError(editWorkout(sql, id, { note: '\u{1F600}'.repeat(501) }), 'at most 500 characters');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('an empty or blank note stores NULL, and so does null', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW, note: 'old' });
    await editWorkout(sql, id, { note: '   ' });
    expect((await workoutRow(sql, id))?.note).toBeNull();

    await editWorkout(sql, id, { note: 'again' });
    await editWorkout(sql, id, { note: '' });
    expect((await workoutRow(sql, id))?.note).toBeNull();

    await editWorkout(sql, id, { note: 'again' });
    await editWorkout(sql, id, { note: null });
    expect((await workoutRow(sql, id))?.note).toBeNull();
    sql.close();
  });

  it('leaves the note alone when it is not given', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW, note: 'keep me' });
    await editWorkout(sql, id, { startedAt: LATER });
    expect((await workoutRow(sql, id))?.note).toBe('keep me');
    sql.close();
  });
});

describe('editWorkout: times', () => {
  it('normalises the times to the toISOString form (an offset and a Z form name the same instant)', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await editWorkout(sql, id, { startedAt: '2026-03-01T10:30:00+01:00', finishedAt: '2026-03-01T11:00:00Z' });
    expect(await workoutRow(sql, id)).toMatchObject({
      started_at: '2026-03-01T09:30:00.000Z',
      finished_at: '2026-03-01T11:00:00.000Z',
    });
    sql.close();
  });

  it('sets a finish time on an open workout, which makes it finished', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await editWorkout(sql, id, { finishedAt: END });
    expect((await getWorkout(sql, id))?.finishedAt).toBe(END);
    sql.close();
  });

  it('allows a finish time equal to the start time', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await editWorkout(sql, id, { finishedAt: NOW });
    expect((await getWorkout(sql, id))?.finishedAt).toBe(NOW);
    sql.close();
  });

  it('refuses a finish time before the start time and writes nothing', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW, note: 'x' });
    const before = await snapshot(sql);
    await expectInputError(editWorkout(sql, id, { finishedAt: '2026-03-01T09:59:59.999Z' }), 'before the start time');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses a finish time before the start time in the same edit, and writes nothing', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const before = await snapshot(sql);
    await expectInputError(
      editWorkout(sql, id, { startedAt: '2026-03-01T12:00:00Z', finishedAt: '2026-03-01T11:00:00Z', note: 'nope' }),
      'before the start time',
    );
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses moving the start past an existing finish time, and writes nothing', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await finishWorkout(sql, id, { now: END });
    const before = await snapshot(sql);
    await expectInputError(editWorkout(sql, id, { startedAt: '2026-03-01T12:00:00Z' }), 'before the start time');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses a finish time before the start time on an open workout, and writes nothing', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const before = await snapshot(sql);
    await expectInputError(editWorkout(sql, id, { finishedAt: '2026-03-01T08:00:00Z' }), 'before the start time');
    expect((await getWorkout(sql, id))?.finishedAt).toBeNull();
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('reopens a finished workout with finishedAt null', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    await finishWorkout(sql, id, { now: END });
    await editWorkout(sql, id, { finishedAt: null });
    expect((await getWorkout(sql, id))?.finishedAt).toBeNull();
    sql.close();
  });

  it('refuses an invalid time (calendar-invalid or not ISO) and writes nothing', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const before = await snapshot(sql);
    await expectInputError(editWorkout(sql, id, { startedAt: '2026-02-31T10:00:00Z' }), 'start time must be an ISO');
    await expectInputError(editWorkout(sql, id, { finishedAt: 'yesterday' }), 'finish time must be an ISO');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses a null start time, which the database does not allow', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const before = await snapshot(sql);
    await expect(editWorkout(sql, id, { startedAt: null as unknown as string })).rejects.toThrow(WorkoutInputError);
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });
});

describe('editWorkout: unknown ids and nothing deleted', () => {
  it('refuses an unknown workout with WorkoutNotFoundError', async () => {
    const sql = await openApp();
    await expect(editWorkout(sql, 'wrk-missing', { note: 'x' })).rejects.toThrow(WorkoutNotFoundError);
    sql.close();
  });

  it('a refused edit on a real workout changes no row, including the other workouts', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW, note: 'a' });
    await startWorkout(sql, { now: LATER, note: 'b' });
    const before = await snapshot(sql);
    await expect(editWorkout(sql, 'wrk-missing', { note: 'x' })).rejects.toThrow(WorkoutNotFoundError);
    await expect(editWorkout(sql, id, { note: 'x'.repeat(501) })).rejects.toThrow(WorkoutInputError);
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('never deletes a workout, an entry or a set', async () => {
    const sql = await openApp();
    const id = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, id, EX_A, { now: NOW });
    await logSet(sql, entry, KG(5, 60), { now: NOW });
    const before = await snapshot(sql);
    await editWorkout(sql, id, { note: null, finishedAt: END });
    await editWorkout(sql, id, { finishedAt: null });
    const after = await snapshot(sql);
    expect(after.workouts).toHaveLength(before.workouts.length);
    expect(after.entries).toHaveLength(before.entries.length);
    expect(after.sets).toHaveLength(before.sets.length);
    sql.close();
  });
});

describe('editing a set (updateSet)', () => {
  it('keeps the set position, its superset group, its entry and its times, and changes only the values given', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const first = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const second = await addExerciseToWorkout(sql, workout, EX_B, { now: NOW });
    const group = await setSuperset(sql, workout, [first, second]);

    const target = await logSet(sql, second, KG(5, 60), { now: NOW });
    const sibling = await logSet(sql, second, KG(8, 30), { now: NOW });
    const siblingBefore = (await snapshot(sql)).sets.find((r) => r.id === sibling);
    const targetBefore = (await snapshot(sql)).sets.find((r) => r.id === target);

    await updateSet(sql, target, { setType: 'normal', reps: 6, weight: 62.5, unit: 'kg' });

    const detail = await getWorkout(sql, workout);
    const entry = detail?.exercises.find((e) => e.id === second);
    expect(entry?.supersetGroup).toBe(group);
    expect(detail?.exercises.find((e) => e.id === first)?.supersetGroup).toBe(group);
    expect(entry?.sets.find((s) => s.id === target)).toMatchObject({
      position: 0,
      setType: 'normal',
      reps: 6,
      weightKg: 62.5,
      enteredWeight: 62.5,
      enteredUnit: 'kg',
      completedAt: NOW,
    });

    const after = (await snapshot(sql)).sets;
    const targetAfter = after.find((r) => r.id === target);
    expect(targetAfter).toEqual({ ...targetBefore, reps: 6, weight_kg: 62.5, entered_weight: 62.5 });
    expect(after.find((r) => r.id === sibling)).toEqual(siblingBefore);
    sql.close();
  });

  it('a refused set edit writes nothing', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    const id = await logSet(sql, entry, KG(5, 60), { now: NOW });
    const before = await snapshot(sql);

    await expectInputError(
      updateSet(sql, id, { setType: 'timed', reps: 5, durationSeconds: 30 }),
      'Reps is not used',
    );
    await expectInputError(updateSet(sql, id, { setType: 'normal', reps: 5, weight: 60 }), 'needs a unit');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });
});
