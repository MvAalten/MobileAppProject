/**
 * Editing a workout's own fields: its note, its start time and its finish time. Sets are edited with
 * `updateSet` in `logging.ts`; this file does not touch them. Nothing is deleted here.
 *
 * Rules (checked before anything is written; one transaction per call):
 * - Only the fields given are changed. A field left out (`undefined`) keeps its value.
 * - `note`: checked by `validateNote`, so it is trimmed, at most 500 characters, and an empty string
 *   (or null) stores NULL.
 * - `startedAt` and `finishedAt`: ISO timestamps, checked and normalised by `toIsoInstant`.
 * - `finishedAt: null` reopens the workout. Any other value sets the finish time, so an open workout
 *   becomes finished.
 * - The finish time may not be before the start time, after applying this edit. This is checked for
 *   the new pair, so moving the start past an existing finish time is refused too. A finish time equal
 *   to the start time is allowed.
 * - An unknown workout id throws `WorkoutNotFoundError`.
 * - A refused edit writes nothing.
 */
import type { Database } from '@/db';
import { WorkoutInputError } from './errors';
import { toIsoInstant } from './instants';
import { validateNote, WorkoutNotFoundError } from './logging';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;

export type WorkoutEdit = {
  /** Trimmed note; an empty string or null removes it. Left out: unchanged. */
  note?: string | null;
  /** ISO timestamp. Left out: unchanged. */
  startedAt?: string;
  /** ISO timestamp to set the finish time, or null to reopen. Left out: unchanged. */
  finishedAt?: string | null;
};

export async function editWorkout(sql: Sql, workoutId: string, edit: WorkoutEdit): Promise<void> {
  if (typeof edit !== 'object' || edit === null) throw new WorkoutInputError('An edit must be an object.');

  const note = edit.note === undefined ? undefined : validateNote(edit.note);
  const startedAt = edit.startedAt === undefined ? undefined : toIsoInstant(edit.startedAt, 'The start time');
  const finishedAt =
    edit.finishedAt === undefined
      ? undefined
      : edit.finishedAt === null
        ? null
        : toIsoInstant(edit.finishedAt, 'The finish time');

  await sql.transaction(async (tx) => {
    const current = await tx.execute('SELECT started_at, finished_at FROM workouts WHERE id = ?', [workoutId]);
    const row = current.rows[0];
    if (!row) throw new WorkoutNotFoundError(workoutId);

    const newStarted = startedAt ?? String(row.started_at);
    const newFinished =
      finishedAt !== undefined ? finishedAt : row.finished_at === null ? null : String(row.finished_at);
    if (newFinished !== null && Date.parse(newFinished) < Date.parse(newStarted)) {
      throw new WorkoutInputError('The finish time must not be before the start time.');
    }

    const assignments: string[] = [];
    const values: (string | null)[] = [];
    if (note !== undefined) {
      assignments.push('note = ?');
      values.push(note);
    }
    if (startedAt !== undefined) {
      assignments.push('started_at = ?');
      values.push(startedAt);
    }
    if (finishedAt !== undefined) {
      assignments.push('finished_at = ?');
      values.push(finishedAt);
    }
    if (assignments.length > 0) {
      await tx.execute(`UPDATE workouts SET ${assignments.join(', ')} WHERE id = ?`, [...values, workoutId]);
    }
  });
}
