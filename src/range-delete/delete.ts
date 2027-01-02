/**
 * Data for "Delete by date range": selects what a range would delete (the preview), and deletes exactly
 * that selection in one transaction.
 *
 * What is deleted, and why it matches the single deletes:
 * - Workouts: finished workouts whose local start day is in the range. Each one goes the way
 *   `deleteWorkout` (`workouts/workout-delete.ts`) deletes it: its sets, then its exercise entries, then
 *   the workout row. This module deletes those rows by id instead of calling `deleteWorkout`, because
 *   that function opens its own transaction and this one must cover the whole range.
 *   Like `deleteWorkout`, it needs an explicit `confirm: true`.
 * - Open workouts (no `finished_at`) are never deleted here. The Gym tab owns them.
 * - Food diary entries whose `day` is in the range. Each one goes the way `deleteEntry`
 *   (`food/diary.ts`) deletes it: the entry row only. The food is never changed, and an entry of an
 *   archived food is deleted too, exactly as the single delete does.
 *
 * The preview (`snapshotRange`) returns the counts for display and the exact ids of every row it
 * selects. `deleteRange` recomputes the ids inside its transaction, before any delete, and deletes only
 * when the recomputed ids equal the previewed ids exactly. Otherwise it deletes nothing. So the delete
 * removes exactly the rows in the preview, or nothing.
 *
 * Nothing outside the range is touched. The app connection does not enable SQLite foreign keys, so the
 * schema cascades do not run; the children are deleted explicitly, by id, in the order sets, entries,
 * workouts.
 *
 * Device-free: this module imports only types from '@/db' and the rules, so it never loads the platform.
 */
import type { Database } from '@/db';
import {
  checkRange,
  dayInRange,
  localDayOf,
  RangeDeleteInputError,
  type DateRange,
  type RangeCounts,
  type RangeKinds,
} from './rules';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Statements = Pick<Database['connection'], 'execute'>;

/** Ids per `IN (...)` list, so a large range stays under SQLite's bound-parameter limit. */
const CHUNK = 200;

/** The exact row ids a range selects. Each list is sorted, so two selections compare with `sameIds`. */
export type RangeIds = {
  /** Finished workouts in the range. */
  workouts: string[];
  /** `workout_exercises` rows of those workouts. */
  exerciseEntries: string[];
  /** `workout_sets` rows of those exercise entries. */
  sets: string[];
  /** `food_diary_entries` rows whose day is in the range. */
  diaryEntries: string[];
  /** Open workouts whose start day is in the range. They are kept, not deleted. */
  openWorkoutsKept: string[];
};

/**
 * What the user saw in the preview: the range and kinds it was made for, the counts shown, and the exact
 * ids selected. `deleteRange` takes this as its `expected` and checks all of it.
 */
export type RangePreviewSnapshot = {
  from: string;
  to: string;
  kinds: RangeKinds;
  counts: RangeCounts;
  ids: RangeIds;
};

export type DeleteRangeOptions = {
  /** Must be exactly `true`. Any other value refuses the delete and changes nothing. */
  confirm: boolean;
  /**
   * The preview the user confirmed. Its range and kinds must equal the arguments of `deleteRange`. Inside
   * the transaction the ids are recomputed, and the delete runs only when they equal the previewed ids.
   */
  expected: RangePreviewSnapshot;
};

export type DeleteRangeResult = RangeCounts;

const ID_KEYS = ['workouts', 'exerciseEntries', 'sets', 'diaryEntries', 'openWorkoutsKept'] as const;

function sortedCopy(ids: readonly string[]): string[] {
  return [...ids].sort();
}

/** True when both selections hold the same ids in every list, in any order. */
function sameIds(a: RangeIds, b: RangeIds): boolean {
  return ID_KEYS.every((key) => {
    const left = sortedCopy(a[key]);
    const right = sortedCopy(b[key]);
    return left.length === right.length && left.every((id, i) => id === right[i]);
  });
}

function countsOf(ids: RangeIds): RangeCounts {
  return {
    workouts: ids.workouts.length,
    exerciseEntries: ids.exerciseEntries.length,
    sets: ids.sets.length,
    diaryEntries: ids.diaryEntries.length,
    openWorkoutsKept: ids.openWorkoutsKept.length,
  };
}

function emptyIds(): RangeIds {
  return { workouts: [], exerciseEntries: [], sets: [], diaryEntries: [], openWorkoutsKept: [] };
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function placeholders(count: number): string {
  return new Array(count).fill('?').join(', ');
}

function idsOf(rows: Record<string, unknown>[]): string[] {
  return rows.map((row) => String(row.id));
}

/** Finished and open workouts whose local start day is in the range. Reads only. */
async function selectWorkouts(sql: Statements, range: DateRange): Promise<{ finished: string[]; open: string[] }> {
  const rows = (await sql.execute('SELECT id, started_at, finished_at FROM workouts ORDER BY started_at, id', []))
    .rows;
  const finished: string[] = [];
  const open: string[] = [];
  for (const row of rows) {
    const day = localDayOf(String(row.started_at));
    if (!dayInRange(day, range)) continue;
    if (row.finished_at === null || row.finished_at === undefined) {
      open.push(String(row.id));
    } else {
      finished.push(String(row.id));
    }
  }
  return { finished, open };
}

async function selectWorkoutChildren(sql: Statements, workoutIds: readonly string[]): Promise<{ entries: string[]; sets: string[] }> {
  const entries: string[] = [];
  const sets: string[] = [];
  for (const part of chunks(workoutIds, CHUNK)) {
    const list = placeholders(part.length);
    entries.push(
      ...idsOf(
        (await sql.execute(`SELECT id FROM workout_exercises WHERE workout_id IN (${list})`, part)).rows,
      ),
    );
    sets.push(
      ...idsOf(
        (
          await sql.execute(
            `SELECT s.id AS id
               FROM workout_sets s
               JOIN workout_exercises we ON we.id = s.workout_exercise_id
              WHERE we.workout_id IN (${list})`,
            part,
          )
        ).rows,
      ),
    );
  }
  return { entries, sets };
}

async function selectDiary(sql: Statements, range: DateRange): Promise<string[]> {
  return idsOf(
    (await sql.execute('SELECT id FROM food_diary_entries WHERE day >= ? AND day <= ? ORDER BY id', [range.from, range.to]))
      .rows,
  );
}

/** The ids a delete of this range (with these kinds) would remove. Read only. Kinds not chosen give no ids. */
async function selectRange(sql: Statements, range: DateRange, kinds: RangeKinds): Promise<RangeIds> {
  const ids = emptyIds();
  if (kinds.workouts) {
    const workouts = await selectWorkouts(sql, range);
    const children = await selectWorkoutChildren(sql, workouts.finished);
    ids.workouts = workouts.finished;
    ids.exerciseEntries = children.entries;
    ids.sets = children.sets;
    ids.openWorkoutsKept = workouts.open;
  }
  if (kinds.diary) {
    ids.diaryEntries = await selectDiary(sql, range);
  }
  return ids;
}

/**
 * The preview of a range: its counts and the exact ids it selects, for the given dates and kinds. Read
 * only. Refused (`RangeDeleteInputError`) when the dates or kinds break a rule.
 */
export async function snapshotRange(sql: Statements, from: unknown, to: unknown, kinds: RangeKinds): Promise<RangePreviewSnapshot> {
  const checked = checkRange(from, to, kinds);
  if (!checked.ok) throw new RangeDeleteInputError(checked.message);
  const ids = await selectRange(sql, checked.range, checked.kinds);
  return {
    from: checked.range.from,
    to: checked.range.to,
    kinds: checked.kinds,
    counts: countsOf(ids),
    ids,
  };
}

/** The counts of a range's preview. Read only. See `snapshotRange`. */
export async function countRange(sql: Statements, from: unknown, to: unknown, kinds: RangeKinds): Promise<RangeCounts> {
  return (await snapshotRange(sql, from, to, kinds)).counts;
}

async function deleteIds(tx: Statements, ids: RangeIds): Promise<void> {
  for (const part of chunks(ids.sets, CHUNK)) {
    await tx.execute(`DELETE FROM workout_sets WHERE id IN (${placeholders(part.length)})`, part);
  }
  for (const part of chunks(ids.exerciseEntries, CHUNK)) {
    await tx.execute(`DELETE FROM workout_exercises WHERE id IN (${placeholders(part.length)})`, part);
  }
  for (const part of chunks(ids.workouts, CHUNK)) {
    await tx.execute(`DELETE FROM workouts WHERE id IN (${placeholders(part.length)})`, part);
  }
  for (const part of chunks(ids.diaryEntries, CHUNK)) {
    await tx.execute(`DELETE FROM food_diary_entries WHERE id IN (${placeholders(part.length)})`, part);
  }
}

/**
 * Deletes the workouts and/or food diary entries of the range, in one transaction. Refused (and nothing
 * changes) when `options.confirm` is not exactly `true`, when `options.expected` is missing, when the
 * dates or kinds break a rule, when `options.expected` is for another range or other kinds, or when the
 * ids recomputed inside the transaction are not exactly the previewed ids (the data changed since the
 * preview). Returns the counts of the rows that were deleted.
 */
export async function deleteRange(
  sql: Sql,
  from: unknown,
  to: unknown,
  kinds: RangeKinds,
  options: DeleteRangeOptions,
): Promise<DeleteRangeResult> {
  // Optional chain on purpose: a call with no options object must give the refusal, not a TypeError.
  if (options?.confirm !== true) {
    throw new RangeDeleteInputError('Deleting a date range must be confirmed (confirm: true).');
  }
  if (!options.expected?.ids) {
    throw new RangeDeleteInputError('Deleting a date range needs the counts from the preview. Nothing was deleted.');
  }
  const checked = checkRange(from, to, kinds);
  if (!checked.ok) throw new RangeDeleteInputError(checked.message);
  const { range } = checked;

  // The preview must be for this range and these kinds. Checked before any read, so a mismatch is refused
  // even when the counts would happen to match.
  const expected = options.expected;
  if (
    expected.from !== range.from ||
    expected.to !== range.to ||
    expected.kinds?.workouts !== checked.kinds.workouts ||
    expected.kinds?.diary !== checked.kinds.diary
  ) {
    throw new RangeDeleteInputError(
      'The preview is for a different range or different kinds, so nothing was deleted. Preview the range again.',
    );
  }

  let result: DeleteRangeResult | undefined;
  await sql.transaction(async (tx) => {
    // The ids are selected in this transaction, before any delete, and must equal the previewed ids.
    const found = await selectRange(tx, range, checked.kinds);
    if (!sameIds(found, expected.ids)) {
      throw new RangeDeleteInputError(
        'The data changed since the preview, so nothing was deleted. Preview the range again.',
      );
    }
    await deleteIds(tx, found);
    result = countsOf(found);
  });
  if (!result) throw new Error('Deleting the date range did not complete.');
  return result;
}
