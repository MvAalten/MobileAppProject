/**
 * Weight units: the pure conversion rules. No device imports, no database, no clock.
 *
 * Storage truth: every weight is stored in kg (`weight_kg`). The unit the user typed is kept per set
 * (`entered_unit`). `toKilograms` (here, re-exported by `logging.ts`) is the one place that turns an
 * entered lbs value into kg for storage. The display preference (`getWeightUnitPreference`, see
 * `units-preference.ts`) only changes how a stored kg value is shown. Switching the preference
 * never changes stored data.
 *
 * Conversion constant: 1 lb = 0.45359237 kg (exact, by definition). For display in lbs, 1 kg is
 * shown as 2.20462262 lb. That is 1 / 0.45359237 truncated to 8 decimals. Display values are
 * rounded to 2 decimals; that rounding is for display only and is never written back to storage.
 */

export const WEIGHT_UNITS = ['kg', 'lbs'] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

/** kg per lb: the storage conversion. Used by `toKilograms` and `lbsToKg`. */
export const LB_IN_KG = 0.45359237;

/** lb per kg: display only. Equal to 1 / LB_IN_KG to 8 decimals. */
export const LB_PER_KG = 2.20462262;

/** Round to 2 decimals. Display and rounding helpers only, never used on stored values. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Display value in lbs for a kg amount, rounded to 2 decimals. For display only. */
export function kgToLbs(kg: number): number {
  return round2(kg * LB_PER_KG);
}

/** kg for an lbs amount, rounded to 2 decimals. For display or checks; storage uses `toKilograms`. */
export function lbsToKg(lbs: number): number {
  return round2(lbs * LB_IN_KG);
}

/**
 * Weight in kg for storage. kg is kept as entered. lbs are converted with `LB_IN_KG` and rounded to
 * 0.01 kg, but a positive weight never rounds down to 0 (it becomes 0.01).
 */
export function toKilograms(entered: number, unit: WeightUnit): number {
  if (unit === 'kg') return entered;
  const kg = round2(entered * LB_IN_KG);
  return entered > 0 && kg < 0.01 ? 0.01 : kg;
}

/**
 * The weight in kg to store for a value typed in `unit`. Same function as `toKilograms`, so the
 * entry screen and the logging code can never disagree about the stored value.
 */
export function storedKgFromEntered(entered: number, unit: WeightUnit): number {
  return toKilograms(entered, unit);
}

/**
 * The number to show for a stored kg value in the chosen unit. kg is shown as stored (2 decimals at
 * most). lbs are converted with `kgToLbs`. No plate rounding is applied.
 */
export function displayWeight(kg: number, unit: WeightUnit): number {
  return unit === 'kg' ? round2(kg) : kgToLbs(kg);
}
