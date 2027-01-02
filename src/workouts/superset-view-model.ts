/**
 * Pure rules for the superset control on the Gym tab: the label of a group, which entries the
 * control offers, and when the "Group" button may be used. The data rules (consecutive, 2 to 6,
 * no entry in two groups) are enforced by `src/workouts/supersets.ts`; the UI shows that refusal
 * as it is, so the checks here only decide what to offer and what to say before a write.
 *
 * Device-free: type-only imports, so this file never loads the platform layer or the database.
 * Reads and writes happen in the hook (`hooks/use-workout-logger.ts`).
 */
import type { LoggedExercise } from './logging';

/**
 * Same values as SUPERSET_MIN_ENTRIES and SUPERSET_MAX_ENTRIES in `supersets.ts`. They are copied
 * here because a runtime import of that file would load the platform layer.
 */
export const GROUP_MIN_SELECTED = 2;
export const GROUP_MAX_SELECTED = 6;

export const GROUP_BUSY_MESSAGE = 'Wait for the current change to finish.';

/** "Superset A", "Superset B", ... A group id past 26 is shown as its number. */
export function supersetLabel(group: number): string {
  if (group >= 1 && group <= 26) return `Superset ${String.fromCharCode(64 + group)}`;
  return `Superset ${group}`;
}

/** The entries the control offers to group: those that are in no superset yet, in workout order. */
export function ungroupedEntries(entries: Pick<LoggedExercise, 'id' | 'supersetGroup'>[]): string[] {
  return entries.filter((entry) => entry.supersetGroup === null).map((entry) => entry.id);
}

/**
 * The selected entry ids in workout order, with any that are no longer offered dropped. Sending the
 * ids in this order is what the data layer expects: the run is taken in the order the entries sit.
 */
export function selectionInWorkoutOrder(
  entries: Pick<LoggedExercise, 'id' | 'supersetGroup'>[],
  selectedIds: string[],
): string[] {
  const selected = new Set(selectedIds);
  return ungroupedEntries(entries).filter((id) => selected.has(id));
}

/** Null when "Group" may be pressed now; otherwise the reason it may not. */
export function groupBlockReason(state: { selectedCount: number; busy: boolean }): string | null {
  if (state.busy) return GROUP_BUSY_MESSAGE;
  if (state.selectedCount < GROUP_MIN_SELECTED) return `Pick at least ${GROUP_MIN_SELECTED} exercises to group.`;
  if (state.selectedCount > GROUP_MAX_SELECTED) return `Pick at most ${GROUP_MAX_SELECTED} exercises to group.`;
  return null;
}

/** The text of the button that ungroups a group. */
export function ungroupLabel(group: number): string {
  return `Ungroup ${supersetLabel(group)}`;
}

/** The ids of the distinct groups in a workout, in the order they first appear. */
export function groupsInOrder(entries: Pick<LoggedExercise, 'supersetGroup'>[]): number[] {
  const seen: number[] = [];
  for (const entry of entries) {
    if (entry.supersetGroup !== null && !seen.includes(entry.supersetGroup)) seen.push(entry.supersetGroup);
  }
  return seen;
}
