/**
 * Pure rules for "Delete by date range" in Settings: how the two dates are checked, which kinds of data
 * a range may delete, the span limit, the typed confirmation phrase, and the wording of the count
 * preview and the result.
 *
 * Reading (kept deliberately small, see docs in the PR):
 * - A range is two real calendar dates, `from` and `to`, both INCLUSIVE, in the local calendar (YYYY-MM-DD).
 * - A finished workout belongs to the local date of its `started_at`, the same date the History list shows.
 * - A food diary entry belongs to its `day` column.
 * - At most `RANGE_MAX_SPAN_DAYS` days apart (365, so one span is at most 366 calendar days).
 * - The user picks workouts, food diary entries, or both. Nothing is picked by default in the data layer.
 * - A workout that is still open (no `finished_at`) is never deleted here: the Gym tab owns it. It is
 *   counted as "kept" in the preview and the result.
 *
 * Device-free: this file imports no database and no platform module, so it loads in any test.
 */

/** The longest span, from `from` to `to`, in days: 365 days apart, which is 366 calendar days inclusive. */
export const RANGE_MAX_SPAN_DAYS = 365;

/** The exact text the user must type before a range delete can run. Case and spaces count. */
export const RANGE_CONFIRM_PHRASE = 'DELETE IN RANGE';

const MS_PER_DAY = 86_400_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Which kinds of data a range may delete. At least one must be true for a delete to be allowed. */
export type RangeKinds = {
  workouts: boolean;
  diary: boolean;
};

export type DateRange = {
  /** YYYY-MM-DD, inclusive. */
  from: string;
  /** YYYY-MM-DD, inclusive. */
  to: string;
};

export type RangeCounts = {
  /** Finished workouts in the range (open workouts are not counted here). */
  workouts: number;
  /** Rows of `workout_exercises` belonging to those workouts. */
  exerciseEntries: number;
  /** Rows of `workout_sets` belonging to those workouts. */
  sets: number;
  /** Rows of `food_diary_entries` whose day is in the range. */
  diaryEntries: number;
  /** Open workouts whose start day is in the range. They are kept, not deleted. */
  openWorkoutsKept: number;
};

export type RangeCheck = { ok: true; range: DateRange; kinds: RangeKinds } | { ok: false; message: string };

/** Thrown by the data layer for input that breaks a rule. The message is shown to the user. */
export class RangeDeleteInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RangeDeleteInputError';
  }
}

/** True for YYYY-MM-DD that names a real calendar date (2026-02-31 is refused). */
export function isRangeDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0 to 99 onto 1900 to 1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Days since 1970-01-01 for a checked YYYY-MM-DD day. Consecutive days differ by exactly 1. */
export function dayNumber(day: string): number {
  const date = new Date(0);
  date.setUTCFullYear(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return Math.round(date.getTime() / MS_PER_DAY);
}

/**
 * The local calendar day (YYYY-MM-DD) of an ISO timestamp, or null when it does not parse. Uses the
 * device's local time zone, as the History list does, so the range matches what the user sees.
 */
export function localDayOf(timestamp: string): string | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** True when a checked local day falls inside the range, both ends included. */
export function dayInRange(day: string | null, range: DateRange): boolean {
  return day !== null && day >= range.from && day <= range.to;
}

/**
 * Checks the two dates and the kinds. Returns the checked range, or the first rule it breaks, as text
 * for the user. Nothing is deleted by this function.
 */
export function checkRange(from: unknown, to: unknown, kinds: RangeKinds): RangeCheck {
  if (!isRangeDay(from)) return { ok: false, message: 'From must be a real date in the form YYYY-MM-DD.' };
  if (!isRangeDay(to)) return { ok: false, message: 'To must be a real date in the form YYYY-MM-DD.' };
  if (from > to) return { ok: false, message: 'From must be the same day or before To.' };
  const span = dayNumber(to) - dayNumber(from);
  if (span > RANGE_MAX_SPAN_DAYS) {
    return {
      ok: false,
      message: `A range can cover at most one year (${RANGE_MAX_SPAN_DAYS + 1} days). Pick a shorter range.`,
    };
  }
  if (!kinds || (kinds.workouts !== true && kinds.diary !== true)) {
    return { ok: false, message: 'Choose workouts, food diary entries, or both.' };
  }
  return { ok: true, range: { from, to }, kinds: { workouts: kinds.workouts === true, diary: kinds.diary === true } };
}

/** True only when the typed text is exactly the confirmation phrase. */
export function phraseMatches(typed: unknown): boolean {
  return typed === RANGE_CONFIRM_PHRASE;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Counts of zero for a kind that is not chosen, so a preview never lists it. */
export function emptyCounts(): RangeCounts {
  return { workouts: 0, exerciseEntries: 0, sets: 0, diaryEntries: 0, openWorkoutsKept: 0 };
}

/** True when a preview found nothing to delete (open workouts are kept, so they do not count). */
export function rangeIsEmpty(counts: RangeCounts): boolean {
  return counts.workouts === 0 && counts.diaryEntries === 0;
}

/**
 * The confirmation text shown before the delete, from the counts of the preview. Zero kinds are left
 * out. Example: "This deletes 2 workouts (5 exercises and 14 sets) and 3 food diary entries from
 * 2026-01-01 to 2026-01-31. 1 open workout is kept. This cannot be undone."
 */
export function rangeConfirmText(range: DateRange, counts: RangeCounts): string {
  const kept =
    counts.openWorkoutsKept > 0
      ? ` ${plural(counts.openWorkoutsKept, 'open workout is', 'open workouts are')} kept.`
      : '';
  if (rangeIsEmpty(counts)) {
    return `Nothing to delete from ${range.from} to ${range.to}.${kept}`;
  }
  const parts: string[] = [];
  if (counts.workouts > 0) {
    parts.push(
      `${plural(counts.workouts, 'workout', 'workouts')} (${plural(counts.exerciseEntries, 'exercise', 'exercises')} and ${plural(counts.sets, 'set', 'sets')})`,
    );
  }
  if (counts.diaryEntries > 0) parts.push(plural(counts.diaryEntries, 'food diary entry', 'food diary entries'));
  return `This deletes ${parts.join(' and ')} from ${range.from} to ${range.to}.${kept} This cannot be undone.`;
}

/** The success text after a delete, built only from the counts the data layer actually deleted. */
export function rangeResultText(range: DateRange, deleted: RangeCounts): string {
  const parts: string[] = [];
  if (deleted.workouts > 0) {
    parts.push(
      `${plural(deleted.workouts, 'workout', 'workouts')} (${plural(deleted.exerciseEntries, 'exercise', 'exercises')} and ${plural(deleted.sets, 'set', 'sets')})`,
    );
  }
  if (deleted.diaryEntries > 0) parts.push(plural(deleted.diaryEntries, 'food diary entry', 'food diary entries'));
  const what = parts.length === 0 ? 'Nothing was deleted' : `Deleted ${parts.join(' and ')}`;
  const kept =
    deleted.openWorkoutsKept > 0
      ? ` ${plural(deleted.openWorkoutsKept, 'open workout was', 'open workouts were')} kept.`
      : '';
  return `${what} from ${range.from} to ${range.to}.${kept}`;
}

/**
 * The one-line description shown above the range fields. It names only the kinds ticked, so the copy
 * never promises a delete of a kind the user did not choose.
 */
export function rangeScopeText(kinds: RangeKinds): string {
  const workouts = kinds.workouts === true;
  const diary = kinds.diary === true;
  if (!workouts && !diary) return 'Choose workouts, food diary entries, or both.';
  if (workouts && diary) {
    return 'Deletes finished workouts and food diary entries in the range (workouts by start day, diary entries by day), both days included. Open workouts are kept. A range can cover at most one year. It cannot be undone.';
  }
  if (workouts) {
    return 'Deletes finished workouts whose start day is in the range, both days included. Open workouts are kept. A range can cover at most one year. It cannot be undone.';
  }
  return 'Deletes food diary entries whose day is in the range, both days included. A range can cover at most one year. It cannot be undone.';
}
