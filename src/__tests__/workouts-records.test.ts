import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  addExerciseToWorkout,
  logSet,
  startWorkout,
  WorkoutInputError,
  type SetInput,
} from '@/workouts/logging';
import { getPersonalRecords, getProgressSeries } from '@/workouts/records';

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
const LATE = '2026-03-03T10:00:00.000Z';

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

/** A workout started at `startedAt`, with one entry for `exerciseId`; sets get `createdAt`. */
async function workoutWith(
  sql: MemorySql,
  exerciseId: string,
  startedAt: string,
  createdAt: string,
  sets: SetInput[],
): Promise<{ workout: string; entry: string; setIds: string[] }> {
  const workout = await startWorkout(sql, { now: startedAt });
  const entry = await addExerciseToWorkout(sql, workout, exerciseId, { now: createdAt });
  const setIds: string[] = [];
  for (const set of sets) setIds.push(await logSet(sql, entry, set, { now: createdAt }));
  return { workout, entry, setIds };
}

const KG = (reps: number, weight: number): SetInput => ({ setType: 'normal', reps, weight, unit: 'kg' });
const WARMUP = (reps: number, weight: number): SetInput => ({ setType: 'warmup', reps, weight, unit: 'kg' });

describe('records: values and the Epley formula', () => {
  it('100 kg x 5 gives an estimated 1RM of 116.67 (100 * (1 + 5 / 30), rounded)', async () => {
    const sql = await openApp();
    const { workout, setIds } = await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 100)]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.bestEstimated1Rm).toEqual({
      value: 116.67,
      setId: setIds[0],
      workoutId: workout,
      startedAt: EARLY,
      reps: 5,
      weightKg: 100,
    });
    sql.close();
  });

  it('heaviest is the largest weight with the reps it was done for; most reps is at any weight', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(10, 80), KG(3, 100)]);
    await workoutWith(sql, EX_A, MID, MID, [KG(15, 40)]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.heaviest).toMatchObject({ value: 100, reps: 3, weightKg: 100, startedAt: EARLY });
    expect(records.mostReps).toMatchObject({ value: 15, reps: 15, weightKg: 40, startedAt: MID });
    sql.close();
  });

  it('stored kg values are returned as the stored kg (the lbs conversion happens on entry)', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [{ setType: 'normal', reps: 5, weight: 225, unit: 'lbs' }]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.heaviest?.value).toBe(102.06);
    expect(records.heaviest?.weightKg).toBe(102.06);
    sql.close();
  });

  it('returns nulls when there are no working sets', async () => {
    const sql = await openApp();
    expect(await getPersonalRecords(sql, EX_A)).toEqual({
      heaviest: null,
      mostReps: null,
      bestEstimated1Rm: null,
    });
    sql.close();
  });

  it('rejects an empty exercise id', async () => {
    const sql = await openApp();
    await expect(getPersonalRecords(sql, '')).rejects.toBeInstanceOf(WorkoutInputError);
    sql.close();
  });
});

describe('records: which set types count', () => {
  it('warm-ups and dropsets are never records', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      WARMUP(20, 150),
      { setType: 'dropset', reps: 30, weight: 200, unit: 'kg' },
      KG(5, 100),
    ]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.heaviest?.value).toBe(100);
    expect(records.mostReps?.value).toBe(5);
    expect(records.bestEstimated1Rm?.value).toBe(116.67);
    sql.close();
  });

  it('failure and amrap sets count', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      { setType: 'failure', reps: 6, weight: 90, unit: 'kg' },
      { setType: 'amrap', reps: 9, weight: 60, unit: 'kg' },
    ]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.heaviest?.value).toBe(90);
    expect(records.mostReps?.value).toBe(9);
    sql.close();
  });

  it('a bodyweight set is not a heaviest record, but its reps count for most reps', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [{ setType: 'bodyweight', reps: 25 }]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.heaviest).toBeNull();
    expect(records.bestEstimated1Rm).toBeNull();
    // Bodyweight is not a working set type, so it is not a most-reps record either.
    expect(records.mostReps).toBeNull();
    sql.close();
  });
});

describe('records: ties and the 1RM range', () => {
  it('a tie keeps the set logged first (earlier created_at)', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, MID, LATE, [KG(5, 100)]);
    const first = await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 100)]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.heaviest?.setId).toBe(first.setIds[0]);
    expect(records.heaviest?.workoutId).toBe(first.workout);
    expect(records.bestEstimated1Rm?.setId).toBe(first.setIds[0]);
    sql.close();
  });

  it('with the same created_at, the smaller id is the earlier set', async () => {
    const sql = await openApp();
    // Same created_at: ids come from the counter, so the first logged set has the smaller id.
    const a = await workoutWith(sql, EX_A, EARLY, EARLY, [KG(8, 60)]);
    await workoutWith(sql, EX_A, MID, EARLY, [KG(8, 60)]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.mostReps?.setId).toBe(a.setIds[0]);
    sql.close();
  });

  it('reps above 12 are skipped for the 1RM only; they still count for most reps and heaviest', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(15, 100)]);
    const records = await getPersonalRecords(sql, EX_A);
    expect(records.bestEstimated1Rm).toBeNull();
    expect(records.mostReps?.value).toBe(15);
    expect(records.heaviest?.value).toBe(100);
    sql.close();
  });

  it('12 reps is included in the 1RM', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(12, 50)]);
    expect((await getPersonalRecords(sql, EX_A)).bestEstimated1Rm?.value).toBe(70);
    sql.close();
  });
});

describe('progress series', () => {
  it('one point per workout, oldest first, with the workout started_at as the date', async () => {
    const sql = await openApp();
    const late = await workoutWith(sql, EX_A, LATE, LATE, [KG(5, 100)]);
    const early = await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 80)]);
    const series = await getProgressSeries(sql, EX_A, { metric: 'topWeight' });
    expect(series).toEqual([
      { workoutId: early.workout, date: EARLY, value: 80 },
      { workoutId: late.workout, date: LATE, value: 100 },
    ]);
    sql.close();
  });

  it('best1Rm, topWeight and volume use the working sets, rounded where needed', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [
      WARMUP(20, 150),
      KG(5, 100),
      { setType: 'amrap', reps: 8, weight: 60.5, unit: 'kg' },
    ]);
    expect(await getProgressSeries(sql, EX_A, { metric: 'best1Rm' })).toEqual([
      { workoutId: expect.any(String), date: EARLY, value: 116.67 },
    ]);
    expect(await getProgressSeries(sql, EX_A, { metric: 'topWeight' })).toEqual([
      { workoutId: expect.any(String), date: EARLY, value: 100 },
    ]);
    // 100 * 5 + 60.5 * 8 = 500 + 484 = 984; warm-up (20 x 150) is excluded.
    expect(await getProgressSeries(sql, EX_A, { metric: 'volume' })).toEqual([
      { workoutId: expect.any(String), date: EARLY, value: 984 },
    ]);
    sql.close();
  });

  it('a workout with only warm-ups has no point', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [WARMUP(10, 40)]);
    await workoutWith(sql, EX_A, MID, MID, [KG(5, 50)]);
    expect(await getProgressSeries(sql, EX_A, { metric: 'volume' })).toHaveLength(1);
    sql.close();
  });

  it('best1Rm leaves out a workout where every working set has more than 12 reps', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(20, 40)]);
    await workoutWith(sql, EX_A, MID, MID, [KG(5, 100)]);
    const series = await getProgressSeries(sql, EX_A, { metric: 'best1Rm' });
    expect(series.map((p) => p.date)).toEqual([MID]);
    sql.close();
  });

  it('since keeps only workouts started at or after the instant, compared as instants', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 80)]);
    const kept = await workoutWith(sql, EX_A, MID, MID, [KG(5, 90)]);
    // Same instant as MID, written with milliseconds: still counts.
    const series = await getProgressSeries(sql, EX_A, {
      metric: 'topWeight',
      since: '2026-03-02T10:00:00Z',
    });
    expect(series).toEqual([{ workoutId: kept.workout, date: MID, value: 90 }]);
    sql.close();
  });

  it('since with a different offset is compared as an instant', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 80)]);
    const kept = await workoutWith(sql, EX_A, MID, MID, [KG(5, 90)]);
    // 11:00 at +01:00 is 10:00Z.
    const series = await getProgressSeries(sql, EX_A, {
      metric: 'topWeight',
      since: '2026-03-02T11:00:00.000+01:00',
    });
    expect(series.map((p) => p.workoutId)).toEqual([kept.workout]);
    sql.close();
  });

  it('an invalid since is refused with WorkoutInputError', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 80)]);
    for (const since of ['not a date', '2026-03-02', 'March 2 2026', '']) {
      await expect(getProgressSeries(sql, EX_A, { metric: 'volume', since })).rejects.toBeInstanceOf(
        WorkoutInputError,
      );
    }
    sql.close();
  });

  it('an unknown metric is refused', async () => {
    const sql = await openApp();
    await expect(
      getProgressSeries(sql, EX_A, { metric: 'bogus' as unknown as 'volume' }),
    ).rejects.toBeInstanceOf(WorkoutInputError);
    sql.close();
  });

  it('an archived exercise still has records and series', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_B, EARLY, EARLY, [KG(6, 25)]);
    await archiveExercise(sql, EX_B);
    expect((await getPersonalRecords(sql, EX_B)).heaviest?.value).toBe(25);
    expect(await getProgressSeries(sql, EX_B, { metric: 'volume' })).toEqual([
      { workoutId: expect.any(String), date: EARLY, value: 150 },
    ]);
    sql.close();
  });
});

describe('records: unfinished workouts and the since check', () => {
  it('a set in a workout that is still open counts for records and the series', async () => {
    const sql = await openApp();
    await workoutWith(sql, EX_A, EARLY, EARLY, [KG(5, 100)]);
    expect((await getPersonalRecords(sql, EX_A)).heaviest?.value).toBe(100);
    expect((await getProgressSeries(sql, EX_A, { metric: 'topWeight' })).map((p) => p.value)).toEqual([100]);
    sql.close();
  });

  it('refuses a since date that does not exist, such as 2026-02-31', async () => {
    const sql = await openApp();
    await expect(getProgressSeries(sql, EX_A, { metric: 'topWeight', since: '2026-02-31T10:00:00Z' })).rejects.toThrow(
      WorkoutInputError,
    );
    sql.close();
  });
});
