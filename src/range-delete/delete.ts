/**
 * Data for "Delete by date range": counts what a range would delete, and deletes it in one transaction.
 *
 * What is deleted, and why it matches the single deletes:
 * - Workouts: finished workouts whose local start day is in the range. Each one goes the way
 *   `deleteWorkout` (`workouts/workout-delete.ts`) deletes it: its sets, then its exercise entries, then
 *   the workout row. This module repeats those three statements instead of calling `deleteWorkout`,
 *   because that function opens its own transaction and this one must cover the whole range.
 *   Like `deleteWorkout`, it needs an explicit `confirm: true`.
 * - Open workouts (no `finished_at`) are never deleted here. The Gym tab owns them.
 * - Food diary entries whose `day` is in the range. Each one goes the way `deleteEntry`
 *   (`food/diary.ts`) deletes it: the entry row only. The food is never changed, and an entry of an
 *   archived food is deleted too, exactly as the single delete does.
 *
 * Nothing outside the range is touched. The counts in the result are counted inside the same
 * transaction, just before the deletes, so they are what was actually deleted.
 *
 * The app connection does not enable SQLite foreign keys, so the schema cascades do not run; the
 * children are deleted explicitly, in the order sets, entries, workouts.
 *
 * Device-free: this module imports only types from '@/db' and the rules, so it never loads the platform.
 */
import type { Database } from '@/db';
import {
  checkRange,
  dayInRange,
  emptyCounts,
  localDayOf,
  RangeDeleteInputError,
  type DateRange,
  type RangeCounts,
  type RangeKinds,
} from './rules';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Database['connection'], 'execute'>;

/** Ids per `IN (...)` list, so a large range stays under SQLite's bound-parameter limit. */
const CHUNK = 200;

export type DeleteRangeOptions = {
  /** Must be exactly `true`. Any other value refuses the delete and changes nothing. */
  confirm: boolean;
  /**
   * The counts the user saw in the preview. Recounted inside the transaction; the delete runs only when
   * every count is equal, otherwise it refuses and changes nothing.
   */
  expected: RangeCounts;
};

function sameCounts(a: RangeCounts, b: RangeCounts): boolean {
  return (
    a.workouts === b.workouts &&
    a.exerciseEntries === b.exerciseEntries &&
    a.sets === b.sets &&
    a.diaryEntries === b.diaryEntries &&
    a.openWorkoutsKept === b.openWorkoutsKept
  );
}

export type DeleteRangeResult = RangeCounts;

function count(rows: Record<string, unknown>[]): number {
  return Number(rows[0]?.n ?? 0);
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function placeholders(count: number): string {
  return new Array(count).fill('?').join(', ');
}

type WorkoutSelection = { finishedIds: string[]; openKept: number };

/** The finished and open workouts whose local start day is in the range. Reads only. */
async function selectWorkouts(sql: Reader, range: DateRange): Promise<WorkoutSelection> {
  const rows = (await sql.execute('SELECT id, started_at, finished_at FROM workouts ORDER BY started_at, id', []))
    .rows;
  const finishedIds: string[] = [];
  let openKept = 0;
  for (const row of rows) {
    const day = localDayOf(String(row.started_at));
    if (!dayInRange(day, range)) continue;
    if (row.finished_at === null || row.finished_at === undefined) {
      openKept += 1;
    } else {
      finishedIds.push(String(row.id));
    }
  }
  return { finishedIds, openKept };
}

async function countWorkoutChildren(sql: Reader, ids: readonly string[]): Promise<{ exerciseEntries: number; sets: number }> {
  let exerciseEntries = 0;
  let sets = 0;
  for (const part of chunks(ids, CHUNK)) {
    const list = placeholders(part.length);
    exerciseEntries += count(
      (await sql.execute(`SELECT count(*) AS n FROM workout_exercises WHERE workout_id IN (${list})`, part)).rows,
    );
    sets += count(
      (
        await sql.execute(
          `SELECT count(*) AS n
             FROM workout_sets s
             JOIN workout_exercises we ON we.id = s.workout_exercise_id
            WHERE we.workout_id IN (${list})`,
          part,
        )
      ).rows,
    );
  }
  return { exerciseEntries, sets };
}

async function countDiary(sql: Reader, range: DateRange): Promise<number> {
  return count(
    (await sql.execute('SELECT count(*) AS n FROM food_diary_entries WHERE day >= ? AND day <= ?', [range.from, range.to]))
      .rows,
  );
}

/**
 * What a delete of this range would remove, with the kinds not chosen counted as zero. Read only.
 * Refused (`RangeDeleteInputError`) when the dates or kinds break a rule.
 */
export async function countRange(sql: Reader, from: unknown, to: unknown, kinds: RangeKinds): Promise<RangeCounts> {
  const checked = checkRange(from, to, kinds);
  if (!checked.ok) throw new RangeDeleteInputError(checked.message);
  const counts = emptyCounts();
  if (checked.kinds.workouts) {
    const selection = await selectWorkouts(sql, checked.range);
    const children = await countWorkoutChildren(sql, selection.finishedIds);
    counts.workouts = selection.finishedIds.length;
    counts.exerciseEntries = children.exerciseEntries;
    counts.sets = children.sets;
    counts.openWorkoutsKept = selection.openKept;
  }
  if (checked.kinds.diary) {
    counts.diaryEntries = await countDiary(sql, checked.range);
  }
  return counts;
}

/**
 * Deletes the workouts and/or food diary entries of the range, in one transaction. Refused (and nothing
 * changes) when `options.confirm` is not exactly `true`, when `options.expected` is missing, when the
 * dates or kinds break a rule, or when the recount inside the transaction differs from `options.expected`
 * (the data changed since the preview). Returns the counts that were actually deleted.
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
  if (!options.expected) {
    throw new RangeDeleteInputError('Deleting a date range needs the counts from the preview. Nothing was deleted.');
  }
  const checked = checkRange(from, to, kinds);
  if (!checked.ok) throw new RangeDeleteInputError(checked.message);
  const { range } = checked;

  let result: DeleteRangeResult | undefined;
  await sql.transaction(async (tx) => {
    // The same counts the preview showed, read in this transaction before anything is deleted.
    const found = await countRange(tx, range.from, range.to, checked.kinds);
    if (!sameCounts(found, options.expected)) {
      throw new RangeDeleteInputError(
        'The data changed since the preview, so nothing was deleted. Preview the range again.',
      );
    }

    const deleted = emptyCounts();

    if (checked.kinds.workouts) {
      const selection = await selectWorkouts(tx, range);
      const ids = selection.finishedIds;
      const children = await countWorkoutChildren(tx, ids);
      for (const part of chunks(ids, CHUNK)) {
        const list = placeholders(part.length);
        await tx.execute(
          `DELETE FROM workout_sets
            WHERE workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id IN (${list}))`,
          part,
        );
        await tx.execute(`DELETE FROM workout_exercises WHERE workout_id IN (${list})`, part);
        await tx.execute(`DELETE FROM workouts WHERE id IN (${list})`, part);
      }
      deleted.workouts = ids.length;
      deleted.exerciseEntries = children.exerciseEntries;
      deleted.sets = children.sets;
      deleted.openWorkoutsKept = selection.openKept;
    }

    if (checked.kinds.diary) {
      deleted.diaryEntries = await countDiary(tx, range);
      await tx.execute('DELETE FROM food_diary_entries WHERE day >= ? AND day <= ?', [range.from, range.to]);
    }

    result = deleted;
  });
  if (!result) throw new Error('Deleting the date range did not complete.');
  return result;
}
