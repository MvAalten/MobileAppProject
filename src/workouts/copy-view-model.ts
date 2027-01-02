/**
 * Pure rules for "Copy from a past workout" on the Gym tab: when the control may be used, the labels
 * of the picker rows, and the text shown after a copy.
 *
 * `copyWorkout` always creates a NEW open workout. It cannot add to a workout that is still open, so
 * the copy is only offered when no workout is open, and the copy is what starts the workout.
 *
 * Device-free: this file imports only types and the device-free history view model, so it never loads
 * the platform layer. Reads and writes happen in the hook (`hooks/use-workout-copy.ts`).
 */
import type { CopyWorkoutResult } from './copy-workout';
import { historyCounts, historyTitle } from './history-view-model';
import type { WorkoutHistoryItem } from './workout-list';

/** Shown where the copy is not offered because a workout is still open. */
export const COPY_OPEN_WORKOUT_MESSAGE =
  'Finish the open workout first. A copy starts a new workout, so it cannot be added to one that is still open.';

/** Shown when a copy is tapped while another change is still running. */
export const COPY_BUSY_MESSAGE = 'Wait for the current change to finish.';

/**
 * Null when the copy may be started now; otherwise the reason it may not. `openWorkoutId` is the id of
 * the open workout on the Gym tab, or null when none is open.
 */
export function copyBlockReason(state: { openWorkoutId: string | null; busy: boolean }): string | null {
  if (state.openWorkoutId !== null) return COPY_OPEN_WORKOUT_MESSAGE;
  if (state.busy) return COPY_BUSY_MESSAGE;
  return null;
}

/** The first line of a picker row: the local start time, such as "2026-03-01 10:05". */
export function copyRowTitle(item: Pick<WorkoutHistoryItem, 'startedAt'>): string {
  return historyTitle(item.startedAt);
}

/** The counts line of a picker row, such as "2 exercises · 6 sets". */
export function copyRowCounts(item: Pick<WorkoutHistoryItem, 'exerciseCount' | 'setCount'>): string {
  return historyCounts(item);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The success text after a copy, built only from the counts `copyWorkout` returned. Example:
 * "Copied 3 exercises and 9 sets from 2026-03-01 10:05. A new workout is open."
 * A source with no exercises is said plainly, so an empty copy is never reported as a full one.
 */
export function copyResultSummary(
  result: Pick<CopyWorkoutResult, 'exerciseCount' | 'setCount'>,
  source: { startedAt: string },
): string {
  const from = historyTitle(source.startedAt);
  if (result.exerciseCount === 0) {
    return `That workout from ${from} had no exercises, so nothing was copied. A new workout is open.`;
  }
  return `Copied ${plural(result.exerciseCount, 'exercise', 'exercises')} and ${plural(result.setCount, 'set', 'sets')} from ${from}. A new workout is open.`;
}
