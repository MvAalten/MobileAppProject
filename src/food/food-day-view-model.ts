/**
 * Pure rules for the Food tab: day navigation, the sentence that says how far over or under the
 * calorie goal the day is, how an unknown total is shown, and the checks on the goal and grams fields
 * before a write. Device-free: it imports only the diary's pure rules and never the platform or the
 * database. The data layer (`diary.ts`) still checks every write again.
 */
import {
  checkGrams,
  type DayStatus,
  DiaryInputError,
  isCalendarDay,
  KCAL_GOAL_MAX,
  KCAL_GOAL_MIN,
} from './diary';

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** The local calendar day of `date`, as YYYY-MM-DD. */
export function dayFromDate(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** The day `delta` days after `day` (negative for earlier). Pure calendar arithmetic, no time zone. */
export function shiftDay(day: string, delta: number): string {
  if (!isCalendarDay(day)) throw new DiaryInputError('Day must be a real calendar date.');
  const date = new Date(0);
  date.setUTCFullYear(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + delta);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

/** The goal comparison in words. Positive difference (goal minus total) is "under", negative "over". */
export function statusSentence(status: DayStatus): string {
  if (status.goalKcal === null) return 'No calorie goal set.';
  if (status.totalKcal === null || status.differenceKcal === null) {
    return 'Total not known, so the day is not compared with the goal.';
  }
  const diff = Math.round(status.differenceKcal);
  if (diff === 0) return 'On goal.';
  return diff > 0 ? `${diff} kcal under goal` : `${-diff} kcal over goal`;
}

/** The day's kcal total. A null total is "not known", never zero. */
export function totalText(total: number | null): string {
  return total === null ? 'Total not known: an entry has no kcal value.' : `Total: ${total} kcal`;
}

/** One entry's kcal. A null value is shown as not given, never as zero. */
export function entryKcalText(kcal: number | null): string {
  return kcal === null ? 'kcal not given' : `${kcal} kcal`;
}

export function goalText(goalKcal: number | null): string {
  return goalKcal === null ? 'No calorie goal set' : `Goal: ${goalKcal} kcal`;
}

/** The goal field: a whole number of kcal from 500 to 10000. Empty is refused (use Clear goal). */
export function checkGoalInput(text: string): Checked<number> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, message: `Enter a goal in kcal, from ${KCAL_GOAL_MIN} to ${KCAL_GOAL_MAX}.` };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: 'The goal must be a whole number of kcal.' };
  const kcal = Number(trimmed);
  if (kcal < KCAL_GOAL_MIN || kcal > KCAL_GOAL_MAX) {
    return { ok: false, message: `The goal must be from ${KCAL_GOAL_MIN} to ${KCAL_GOAL_MAX} kcal.` };
  }
  return { ok: true, value: kcal };
}

/** The grams field: a number (a comma is accepted as the decimal mark) with at most 1 decimal. */
export function checkGramsInput(text: string): Checked<number> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, message: 'Enter the grams.' };
  // One decimal mark (a dot or a comma) with at most one digit after it. "1,000" is refused, not read as 1.
  if (/^\d+[.,]\d{2,}$/.test(trimmed)) return { ok: false, message: 'Grams may have at most 1 decimal.' };
  if (!/^\d+([.,]\d)?$/.test(trimmed)) return { ok: false, message: 'Grams must be a number, such as 150 or 42.5.' };
  const grams = Number(trimmed.replace(',', '.'));
  try {
    return { ok: true, value: checkGrams(grams) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Grams are not valid.' };
  }
}
