/**
 * Copy a whole workout into a new one ("copy workout from a previous day"). The copy is a new, open
 * workout started now: the source is only read, never changed. Reads and writes the workout tables
 * only (migrations 0004 and 0005); no schema change.
 *
 * What is copied, in one transaction:
 * - Every entry of the source, in the source's entry order, with the same exercise id. Archived
 *   exercises are copied as they are. Entries get positions 0, 1, 2, ... in the new workout.
 * - Every set of each entry, in order. Each set goes through `validateSet` (the same check as `logSet`)
 *   and is written with `appendValidatedSet`, so kg is derived from the entered value and unit exactly
 *   as for a typed set. The entered value, unit, set type, reps and duration are carried over.
 *   Copied sets get `completed_at` = `created_at` = the call time.
 * - Superset groups. Entries that share a group in the source share a new group in the copy. New ids
 *   are 1, 2, ... in order of first appearance in the entry order. Each group stays contiguous, since
 *   the source's groups are (see `src/workouts/supersets.ts`) and the order is kept.
 *
 * Not copied: the source's notes, its `started_at`, its `finished_at`, and the times of its sets and
 * entries. The new workout is open (`finished_at` NULL) with `note` NULL, and starts at the call time.
 *
 * All or nothing: if any set is refused, the transaction rolls back and no workout row, entry or set is
 * left behind. The error (`WorkoutInputError`) is thrown. A missing source throws `WorkoutNotFoundError`.
 */
import type { Database } from '@/db';
import {
  appendValidatedSet,
  newSetId,
  newWorkoutExerciseId,
  newWorkoutId,
  validateSet,
  WorkoutNotFoundError,
  type LogOptions,
  type SetType,
  type WeightUnit,
} from './logging';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;

export type CopyWorkoutResult = {
  /** The id of the new (open) workout. */
  workoutId: string;
  /** Number of entries copied. */
  exerciseCount: number;
  /** Number of sets copied. */
  setCount: number;
};

function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/**
 * Copies the source workout into a new open workout started at `options.now` (default: now). Returns
 * the new id and the number of entries and sets copied. See the file comment for the rules.
 */
export async function copyWorkout(
  sql: Sql,
  sourceWorkoutId: string,
  options: LogOptions = {},
): Promise<CopyWorkoutResult> {
  const now = options.now ?? new Date().toISOString();
  const workoutId = await newWorkoutId(options.randomBytes);
  const counts = { exerciseCount: 0, setCount: 0 };

  await sql.transaction(async (tx) => {
    const source = await tx.execute('SELECT id FROM workouts WHERE id = ?', [sourceWorkoutId]);
    if (source.rows.length === 0) throw new WorkoutNotFoundError(sourceWorkoutId);

    const entries = await tx.execute(
      `SELECT id, exercise_id, superset_group
         FROM workout_exercises
        WHERE workout_id = ?
        ORDER BY position`,
      [sourceWorkoutId],
    );

    await tx.execute(
      'INSERT INTO workouts (id, started_at, finished_at, note, created_at) VALUES (?, ?, NULL, NULL, ?)',
      [workoutId, now, now],
    );

    // Source group id -> new group id, numbered 1, 2, ... by first appearance.
    const groups = new Map<number, number>();

    for (const [index, entry] of entries.rows.entries()) {
      let supersetGroup: number | null = null;
      if (entry.superset_group !== null && entry.superset_group !== undefined) {
        const sourceGroup = Number(entry.superset_group);
        let mapped = groups.get(sourceGroup);
        if (mapped === undefined) {
          mapped = groups.size + 1;
          groups.set(sourceGroup, mapped);
        }
        supersetGroup = mapped;
      }

      const entryId = await newWorkoutExerciseId(options.randomBytes);
      await tx.execute(
        `INSERT INTO workout_exercises (id, workout_id, position, exercise_id, superset_group, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [entryId, workoutId, index, String(entry.exercise_id), supersetGroup, now],
      );

      const sets = await tx.execute(
        `SELECT set_type, reps, entered_weight, entered_unit, duration_seconds
           FROM workout_sets
          WHERE workout_exercise_id = ?
          ORDER BY position`,
        [String(entry.id)],
      );
      for (const set of sets.rows) {
        const values = validateSet({
          setType: String(set.set_type) as SetType,
          reps: numberOrNull(set.reps),
          weight: numberOrNull(set.entered_weight),
          unit: (set.entered_unit ?? null) as WeightUnit | null,
          durationSeconds: numberOrNull(set.duration_seconds),
        });
        await appendValidatedSet(tx, entryId, values, await newSetId(options.randomBytes), now);
        counts.setCount += 1;
      }
    }

    counts.exerciseCount = entries.rows.length;
  });

  return { workoutId, exerciseCount: counts.exerciseCount, setCount: counts.setCount };
}
