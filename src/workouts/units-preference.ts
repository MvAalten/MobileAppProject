/**
 * The weight-unit display preference (kg or lbs), stored device-local in `app_meta` under one key.
 * It is not synced and not part of the sets: `weight_kg` stays the stored truth, and changing the
 * preference never touches a set (see `units.ts`).
 *
 * Read: a missing row, or any stored value other than 'kg' or 'lbs', reads as 'kg'. Nothing is
 * repaired or rewritten on read.
 * Write: only 'kg' or 'lbs' is accepted. Anything else throws `WorkoutInputError` and writes nothing.
 */
import type { Database } from '@/db';
import { WorkoutInputError } from './logging';
import { WEIGHT_UNITS, type WeightUnit } from './units';

type Sql = Pick<Database['connection'], 'execute'>;

/** The `app_meta` key that holds the preference. */
export const WEIGHT_UNIT_META_KEY = 'weight_unit';

/** The preference when nothing valid is stored. */
export const WEIGHT_UNIT_DEFAULT: WeightUnit = 'kg';

function isWeightUnit(value: unknown): value is WeightUnit {
  return (WEIGHT_UNITS as readonly unknown[]).includes(value);
}

/** The stored preference, or 'kg' when none is stored or the stored value is not a known unit. */
export async function getWeightUnitPreference(sql: Sql): Promise<WeightUnit> {
  const result = await sql.execute('SELECT value FROM app_meta WHERE key = ?', [WEIGHT_UNIT_META_KEY]);
  const value = result.rows[0]?.value;
  return isWeightUnit(value) ? value : WEIGHT_UNIT_DEFAULT;
}

/** Stores the preference. Refuses any value other than 'kg' or 'lbs' with `WorkoutInputError`. */
export async function setWeightUnitPreference(sql: Sql, unit: unknown): Promise<void> {
  if (!isWeightUnit(unit)) throw new WorkoutInputError('Weight unit must be kg or lbs.');
  await sql.execute(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [WEIGHT_UNIT_META_KEY, unit],
  );
}
