/**
 * Pure rules for the History screen: how a page of past workouts is merged, how a workout's title
 * and counts are shown, when a workout may be edited, and what the delete confirmation says.
 *
 * Device-free: this file imports only types from the workout modules, so it never loads the
 * platform layer. Reads and writes happen in the hook (`hooks/use-workout-history.ts`).
 */
import type { Workout } from './logging';
import type { WorkoutHistoryItem } from './workout-list';

/** Workouts per page in the History list. The paging API caps a page at 100. */
export const HISTORY_PAGE_SIZE = 20;

/** Shown where a set or workout cannot be changed because the workout is still open. */
export const OPEN_WORKOUT_EDIT_MESSAGE =
  'This workout is still open. Finish it in the Gym tab before you change it here.';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Local date and time of a workout start, such as "2026-03-01 10:05". Falls back to the raw text. */
export function historyTitle(startedAt: string): string {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return startedAt;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Counts line for a list row, such as "2 exercises · 6 sets". */
export function historyCounts(item: Pick<WorkoutHistoryItem, 'exerciseCount' | 'setCount'>): string {
  return `${plural(item.exerciseCount, 'exercise', 'exercises')} · ${plural(item.setCount, 'set', 'sets')}`;
}

/** Status of a workout: an open workout is the one the Gym tab can still log to. */
export function historyStatus(finishedAt: string | null): 'open' | 'finished' {
  return finishedAt === null ? 'open' : 'finished';
}

/**
 * Appends a page to the list after the rows already shown. A workout already in the list is not
 * added again, so a row that moved between two reads is not shown twice.
 */
export function mergeHistoryPage(
  current: readonly WorkoutHistoryItem[],
  page: readonly WorkoutHistoryItem[],
): WorkoutHistoryItem[] {
  const seen = new Set(current.map((item) => item.id));
  const added = page.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return [...current, ...added];
}

/** Null when the workout may be edited or deleted from History; otherwise the reason it may not. */
export function workoutChangeBlock(finishedAt: string | null): string | null {
  return finishedAt === null ? OPEN_WORKOUT_EDIT_MESSAGE : null;
}

/** What the delete confirmation says will go, for example "Deletes 2 exercises and 6 sets." */
export function workoutDeleteSummary(workout: Pick<Workout, 'exercises'>): string {
  const exercises = workout.exercises.length;
  const sets = workout.exercises.reduce((total, entry) => total + entry.sets.length, 0);
  return `Deletes ${plural(exercises, 'exercise', 'exercises')} and ${plural(sets, 'set', 'sets')}. This cannot be undone.`;
}
