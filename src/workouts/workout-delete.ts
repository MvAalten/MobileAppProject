/**
 * Deletes one whole workout: its sets, its exercise entries and the workout row. This is the second
 * hard delete of logged data (after `deleteSet` in logging.ts), and it is allowed because the user
 * approved it and chose to delete their own data. It needs `confirm: true`.
 *
 * It never deletes an exercise, another workout, a template or a superset group that belongs to
 * another workout. Exercises the workout referenced stay as they are, archived or not.
 *
 * The app connection does not enable SQLite foreign keys, so the cascades in the schema do not run.
 * The children are deleted explicitly, in one transaction, in this order: sets, entries, workout.
 *
 * This module is device-free: it imports only a type from '@/db' and the error classes.
 */
import type { Database } from '@/db';
import { WorkoutInputError, WorkoutNotFoundError } from './errors';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;

export type DeleteWorkoutOptions = {
  /** Must be exactly `true`. Any other value refuses the delete and changes nothing. */
  confirm: boolean;
};

export type DeleteWorkoutResult = {
  workoutId: string;
  /** Rows deleted from `workout_exercises` (the workout's entries, supersets included). */
  exerciseEntriesDeleted: number;
  /** Rows deleted from `workout_sets`. */
  setsDeleted: number;
};

function count(rows: Record<string, unknown>[]): number {
  return Number(rows[0]?.n ?? 0);
}

/**
 * Deletes the workout `workoutId` with its entries and sets, in one transaction. Refused (and nothing
 * changes) when `confirm` is not exactly `true`, or when the workout does not exist. The counts are
 * read inside the same transaction, just before the deletes.
 */
export async function deleteWorkout(
  sql: Sql,
  workoutId: string,
  options: DeleteWorkoutOptions,
): Promise<DeleteWorkoutResult> {
  // Optional chain on purpose: a call with no options object must give the WorkoutInputError refusal.
  if (options?.confirm !== true) {
    throw new WorkoutInputError('Deleting a workout must be confirmed (confirm: true).');
  }

  let result: DeleteWorkoutResult | undefined;
  await sql.transaction(async (tx) => {
    const header = await tx.execute('SELECT id FROM workouts WHERE id = ?', [workoutId]);
    if (header.rows.length === 0) throw new WorkoutNotFoundError(workoutId);

    const entries = count(
      (await tx.execute('SELECT count(*) AS n FROM workout_exercises WHERE workout_id = ?', [workoutId])).rows,
    );
    const sets = count(
      (
        await tx.execute(
          `SELECT count(*) AS n
             FROM workout_sets s
             JOIN workout_exercises we ON we.id = s.workout_exercise_id
            WHERE we.workout_id = ?`,
          [workoutId],
        )
      ).rows,
    );

    await tx.execute(
      `DELETE FROM workout_sets
        WHERE workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id = ?)`,
      [workoutId],
    );
    await tx.execute('DELETE FROM workout_exercises WHERE workout_id = ?', [workoutId]);
    await tx.execute('DELETE FROM workouts WHERE id = ?', [workoutId]);

    result = { workoutId, exerciseEntriesDeleted: entries, setsDeleted: sets };
  });
  if (!result) throw new Error('Deleting the workout did not complete.');
  return result;
}
