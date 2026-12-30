import { MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';
import { addExerciseToWorkout, getWorkout, logSet, startWorkout, toKilograms, WorkoutInputError } from '@/workouts/logging';
import { displayWeight, kgToLbs, lbsToKg, LB_IN_KG, storedKgFromEntered } from '@/workouts/units';
import {
  getWeightUnitPreference,
  setWeightUnitPreference,
  WEIGHT_UNIT_META_KEY,
} from '@/workouts/units-preference';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// logSet takes its ids from the platform random source; tests use a counter instead (see workouts-logging.test.ts).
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

jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const NOW = '2026-03-01T10:00:00.000Z';
const EX_A = EXERCISE_SEED.exercises[0]!.id;

/** A database with every migration applied, as the app has it. */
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

describe('weight unit preference (app_meta)', () => {
  it('defaults to kg when nothing is stored', async () => {
    const sql = await openApp();
    expect(await getWeightUnitPreference(sql)).toBe('kg');
    sql.close();
  });

  it('round-trips kg and lbs, and overwrites the one key', async () => {
    const sql = await openApp();
    await setWeightUnitPreference(sql, 'lbs');
    expect(await getWeightUnitPreference(sql)).toBe('lbs');
    await setWeightUnitPreference(sql, 'kg');
    expect(await getWeightUnitPreference(sql)).toBe('kg');
    const rows = (await sql.execute('SELECT key, value FROM app_meta')).rows;
    expect(rows).toEqual([{ key: WEIGHT_UNIT_META_KEY, value: 'kg' }]);
    sql.close();
  });

  it('reads an invalid stored value as kg, and does not rewrite it', async () => {
    const sql = await openApp();
    await sql.execute('INSERT INTO app_meta (key, value) VALUES (?, ?)', [WEIGHT_UNIT_META_KEY, 'stone']);
    expect(await getWeightUnitPreference(sql)).toBe('kg');
    expect((await sql.execute('SELECT value FROM app_meta WHERE key = ?', [WEIGHT_UNIT_META_KEY])).rows[0]?.value).toBe(
      'stone',
    );
    sql.close();
  });

  it('refuses to store any unit other than kg or lbs, and stores nothing', async () => {
    const sql = await openApp();
    await setWeightUnitPreference(sql, 'lbs');
    for (const bad of ['LBS', 'pounds', '', null, undefined, 1]) {
      await expect(setWeightUnitPreference(sql, bad)).rejects.toThrow(WorkoutInputError);
    }
    expect(await getWeightUnitPreference(sql)).toBe('lbs');
    sql.close();
  });
});

describe('unit conversion helpers', () => {
  it('kgToLbs(100) is 220.46', () => {
    expect(kgToLbs(100)).toBe(220.46);
  });

  it('lbsToKg(220.46) is 100.00 within the 2-decimal rounding', () => {
    expect(lbsToKg(220.46)).toBe(100);
    expect(Math.abs(lbsToKg(220.46) - 100)).toBeLessThanOrEqual(0.005);
  });

  it('uses the storage constant of 0.45359237 kg per lb', () => {
    expect(LB_IN_KG).toBe(0.45359237);
  });

  it('displayWeight shows kg unchanged to 2 decimals', () => {
    expect(displayWeight(100, 'kg')).toBe(100);
    expect(displayWeight(7.5, 'kg')).toBe(7.5);
    expect(displayWeight(7.456, 'kg')).toBe(7.46);
  });

  it('displayWeight converts stored kg to lbs for the lbs preference, with 2 decimals and no plate rounding', () => {
    expect(displayWeight(100, 'lbs')).toBe(220.46);
    expect(displayWeight(20, 'lbs')).toBe(44.09);
    expect(displayWeight(2.5, 'lbs')).toBe(5.51);
  });

  it('storedKgFromEntered matches toKilograms for lbs and kg input', () => {
    for (const entered of [0, 0.01, 1, 2.2, 45, 100, 220.46, 1000]) {
      expect(storedKgFromEntered(entered, 'lbs')).toBe(toKilograms(entered, 'lbs'));
      expect(storedKgFromEntered(entered, 'kg')).toBe(toKilograms(entered, 'kg'));
    }
    expect(storedKgFromEntered(220.46, 'lbs')).toBe(100);
  });
});

describe('switching the preference never changes stored sets', () => {
  it('keeps weight_kg and the entered value and unit of a logged set', async () => {
    const sql = await openApp();
    const workout = await startWorkout(sql, { now: NOW });
    const entry = await addExerciseToWorkout(sql, workout, EX_A, { now: NOW });
    await logSet(sql, entry, { setType: 'normal', reps: 5, weight: 220.46, unit: 'lbs' }, { now: NOW });

    const before = (await getWorkout(sql, workout))?.exercises[0]?.sets[0];
    expect(before).toMatchObject({ weightKg: 100, enteredWeight: 220.46, enteredUnit: 'lbs' });

    await setWeightUnitPreference(sql, 'lbs');
    await setWeightUnitPreference(sql, 'kg');
    await setWeightUnitPreference(sql, 'lbs');

    const after = (await getWorkout(sql, workout))?.exercises[0]?.sets[0];
    expect(after).toEqual(before);
    expect(after?.weightKg).toBe(100);
    expect(after?.enteredWeight).toBe(220.46);
    expect(after?.enteredUnit).toBe('lbs');
    sql.close();
  });
});
