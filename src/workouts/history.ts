/**
 * Last-time history for an exercise: the sets to suggest when a set is started, and "same as last
 * time". Reads the workout tables only (migration 0004); no schema change. Writes go through
 * `src/workouts/logging.ts`, so the same validation and unit rules apply.
 *
 * "Most recent" workout: the one with the newest `started_at`. Ties are broken by `created_at`, then
 * by `id`. The creation time of an exercise row is never used, so an old workout that gained the
 * exercise later is not treated as recent. The workout being logged is passed as `excludeWorkoutId`
 * and is never read from. An archived exercise has history like any other.
 *
 * Units: suggestions keep the entered value and unit (`enteredWeight`, `enteredUnit`). Nothing is
 * converted on the way out. Copies go back in through `validateSet` on the entered values, so the kg
 * value is derived the same way as for a set typed in again.
 */
import type { Database } from '@/db';
import {
  appendValidatedSet,
  newSetId,
  validateSet,
  WorkoutExerciseNotFoundError,
  WorkoutInputError,
  type LogOptions,
  type SetType,
  type WeightUnit,
} from './logging';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Sql, 'execute'>;

/** Set types that count as a working set for the prefill suggestion. */
export const SUGGESTED_SET_TYPES = ['normal', 'failure', 'amrap'] as const;

export type HistoryOptions = {
  /** The workout being logged now. Its sets are never used as history. */
  excludeWorkoutId?: string | null;
  /** ISO timestamp: only workouts that started strictly before this count as history. */
  before?: string;
};

/** One set from history, with the values as they were stored (kg and the entered value and unit). */
export type HistorySet = {
  setType: SetType;
  reps: number | null;
  weightKg: number | null;
  enteredWeight: number | null;
  enteredUnit: WeightUnit | null;
  durationSeconds: number | null;
};

/** The values to suggest for the next set. The type is always one that the history contains. */
export type Prefill = {
  setType: SetType;
  reps: number | null;
  enteredWeight: number | null;
  enteredUnit: WeightUnit | null;
};

export type PrefillOptions = HistoryOptions & {
  /** The 0-based position the next set will take. Defaults to 0 (the first set). */
  nextPosition?: number;
};

function checkExerciseId(exerciseId: unknown): string {
  if (typeof exerciseId !== 'string' || exerciseId === '') {
    throw new WorkoutInputError('Exercise must be given as an exerciseId.');
  }
  return exerciseId;
}

function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/**
 * The id of the most recent workout that contains the exercise, or null. With `requireSuggestion`,
 * only a workout with a normal, failure or amrap set for the exercise counts.
 */
async function findLastWorkoutId(
  sql: Reader,
  exerciseId: string,
  options: { exclude: (string | null | undefined)[]; before?: string; requireSuggestion: boolean },
): Promise<string | null> {
  const conditions = ['EXISTS (SELECT 1 FROM workout_exercises we WHERE we.workout_id = w.id AND we.exercise_id = ?)'];
  const params: (string | number)[] = [exerciseId];

  for (const id of options.exclude) {
    if (typeof id === 'string' && id !== '') {
      conditions.push('w.id <> ?');
      params.push(id);
    }
  }
  if (options.before !== undefined) {
    // Compare instants, not strings: '…09:00:00Z' and '…09:00:00.000Z' are the same time.
    const before = new Date(options.before);
    if (Number.isNaN(before.getTime())) {
      throw new WorkoutInputError('The history cut-off must be an ISO timestamp.');
    }
    conditions.push('w.started_at < ?');
    params.push(before.toISOString());
  }
  if (options.requireSuggestion) {
    conditions.push(
      `EXISTS (SELECT 1 FROM workout_sets s
                 JOIN workout_exercises we2 ON we2.id = s.workout_exercise_id
                WHERE we2.workout_id = w.id AND we2.exercise_id = ?
                  AND s.set_type IN (${SUGGESTED_SET_TYPES.map(() => '?').join(', ')}))`,
    );
    params.push(exerciseId, ...SUGGESTED_SET_TYPES);
  }

  const result = await sql.execute(
    `SELECT w.id FROM workouts w
      WHERE ${conditions.join(' AND ')}
      ORDER BY w.started_at DESC, w.created_at DESC, w.id DESC
      LIMIT 1`,
    params,
  );
  const row = result.rows[0];
  return row ? String(row.id) : null;
}

/** The sets of the exercise in one workout, in order: by entry position, then set position. */
async function setsOf(sql: Reader, workoutId: string, exerciseId: string): Promise<HistorySet[]> {
  const result = await sql.execute(
    `SELECT s.set_type, s.reps, s.weight_kg, s.entered_weight, s.entered_unit, s.duration_seconds
       FROM workout_sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
      WHERE we.workout_id = ? AND we.exercise_id = ?
      ORDER BY we.position, s.position`,
    [workoutId, exerciseId],
  );
  return result.rows.map((row) => ({
    setType: String(row.set_type) as SetType,
    reps: numberOrNull(row.reps),
    weightKg: numberOrNull(row.weight_kg),
    enteredWeight: numberOrNull(row.entered_weight),
    enteredUnit: (row.entered_unit ?? null) as WeightUnit | null,
    durationSeconds: numberOrNull(row.duration_seconds),
  }));
}

/**
 * The sets of the most recent workout that has a working set (normal, failure or amrap) for the
 * exercise, in position order. Empty if there is no such workout. A workout whose entry for the
 * exercise is still empty is skipped, the same as `prefillForNextSet` and the copy.
 */
export async function getLastSetsForExercise(
  sql: Reader,
  exerciseId: string,
  options: HistoryOptions = {},
): Promise<HistorySet[]> {
  const id = checkExerciseId(exerciseId);
  const workoutId = await findLastWorkoutId(sql, id, {
    exclude: [options.excludeWorkoutId],
    before: options.before,
    requireSuggestion: true,
  });
  if (workoutId === null) return [];
  return setsOf(sql, workoutId, id);
}

/**
 * The suggestion for the next set of an exercise. It comes from the most recent workout with a normal,
 * failure or amrap set for the exercise. Within that workout, the set at `nextPosition` is taken if it
 * exists, otherwise the last set. Its own set type is returned, so no type is invented. Null if there
 * is no such history.
 */
export async function prefillForNextSet(
  sql: Reader,
  exerciseId: string,
  options: PrefillOptions = {},
): Promise<Prefill | null> {
  const id = checkExerciseId(exerciseId);
  const position = options.nextPosition ?? 0;
  if (!Number.isInteger(position) || position < 0) {
    throw new WorkoutInputError('Next position must be a whole number, 0 or more.');
  }
  const workoutId = await findLastWorkoutId(sql, id, {
    exclude: [options.excludeWorkoutId],
    before: options.before,
    requireSuggestion: true,
  });
  if (workoutId === null) return null;
  const sets = await setsOf(sql, workoutId, id);
  // Index over working sets only, so a warm-up never becomes the suggestion for a working set.
  const working = sets.filter((set) => (SUGGESTED_SET_TYPES as readonly string[]).includes(set.setType));
  const picked = working[position] ?? working[working.length - 1];
  if (!picked) return null;
  return {
    setType: picked.setType,
    reps: picked.reps,
    enteredWeight: picked.enteredWeight,
    enteredUnit: picked.enteredUnit,
  };
}

/**
 * "Same as last time": copies the sets of the exercise from its most recent workout into a workout
 * exercise entry, as new sets at the end of that entry, and returns how many were copied. Each set
 * goes through `validateSet` (the same check as `logSet`) and is written with the same insert. The
 * copy runs in one transaction: if any set is refused, nothing is added and the error is thrown.
 * Copied sets get `completed_at` = the call time (`options.now`). The entry's own workout and
 * `options.excludeWorkoutId` are never used as the source.
 */
export async function copyLastWorkoutSets(
  sql: Sql,
  workoutExerciseId: string,
  options: LogOptions & { excludeWorkoutId?: string | null } = {},
): Promise<number> {
  const now = options.now ?? new Date().toISOString();
  let copied = 0;
  await sql.transaction(async (tx) => {
    const entry = await tx.execute('SELECT workout_id, exercise_id FROM workout_exercises WHERE id = ?', [
      workoutExerciseId,
    ]);
    const row = entry.rows[0];
    if (!row) throw new WorkoutExerciseNotFoundError(workoutExerciseId);
    const exerciseId = String(row.exercise_id);

    const sourceId = await findLastWorkoutId(tx, exerciseId, {
      exclude: [String(row.workout_id), options.excludeWorkoutId],
      requireSuggestion: true,
    });
    if (sourceId === null) return;

    for (const set of await setsOf(tx, sourceId, exerciseId)) {
      const values = validateSet({
        setType: set.setType,
        reps: set.reps,
        weight: set.enteredWeight,
        unit: set.enteredUnit,
        durationSeconds: set.durationSeconds,
      });
      await appendValidatedSet(tx, workoutExerciseId, values, await newSetId(options.randomBytes), now);
      copied += 1;
    }
  });
  return copied;
}
