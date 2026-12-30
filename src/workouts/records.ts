/**
 * Personal records and progress series per exercise, computed from the logged sets. Reads the workout
 * tables only (migration 0004); no schema change. Nothing is stored: every call reads the sets again.
 *
 * Working sets are normal, failure and amrap. Warm-ups and dropsets are never records or series
 * points. Bodyweight and timed sets are not counted for weight records (they have no weight or no reps).
 *
 * Records (`getPersonalRecords`):
 * - heaviest: the largest `weight_kg` of a working set; the reps of that set are returned with it.
 * - mostReps: the largest `reps` of a working set, at any weight.
 * - bestEstimated1Rm: the largest Epley estimate, `weight * (1 + reps / 30)`, over working sets with
 *   1 to 12 reps. Sets with more reps are skipped for this record only. Rounded to 2 decimals.
 * Tie rule: when two sets have the same value, the one logged first wins: earlier `created_at`, then
 * smaller `id`. The estimate is compared after rounding, since that is the value returned.
 *
 * Progress series (`getProgressSeries`): one point per workout that has a working set for the exercise,
 * oldest `started_at` first. Metrics:
 * - best1Rm: the best Epley estimate in that workout (sets with 1 to 12 reps). A workout with no such
 *   set has no point.
 * - topWeight: the largest `weight_kg` of a working set in that workout (stored value, no rounding).
 *   A workout with no weighted working set has no point.
 * - volume: the sum of `weight_kg * reps` over the working sets; a set without a weight adds 0.
 *   Rounded to 2 decimals.
 * The `since` option keeps only workouts whose `started_at` is at or after that instant.
 *
 * Units: every value is in kg, as stored. Nothing is converted. Archived exercises have records and
 * series like any other.
 */
import type { Database } from '@/db';
import { WorkoutInputError } from './logging';

type Reader = Pick<Database['connection'], 'execute'>;

/** Set types that count for records and series. Same as the prefill suggestion in history.ts. */
export const WORKING_SET_TYPES = ['normal', 'failure', 'amrap'] as const;

/** The Epley formula is used for 1 to 12 reps only. */
export const EPLEY_MAX_REPS = 12;

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

export type PersonalRecord = {
  /** The record value: kg for heaviest and bestEstimated1Rm, reps for mostReps. */
  value: number;
  setId: string;
  workoutId: string;
  /** The workout's `started_at`. */
  startedAt: string;
  reps: number | null;
  weightKg: number | null;
};

export type PersonalRecords = {
  heaviest: PersonalRecord | null;
  mostReps: PersonalRecord | null;
  bestEstimated1Rm: PersonalRecord | null;
};

export type ProgressMetric = 'best1Rm' | 'topWeight' | 'volume';

export type ProgressOptions = {
  metric: ProgressMetric;
  /** ISO timestamp: only workouts started at or after this instant count. */
  since?: string;
};

export type ProgressPoint = {
  workoutId: string;
  /** The workout's `started_at`. */
  date: string;
  value: number;
};

/** One working set of the exercise, with the workout it belongs to. */
type SetRow = {
  setId: string;
  setType: string;
  reps: number | null;
  weightKg: number | null;
  createdAt: string;
  workoutId: string;
  startedAt: string;
  workoutCreatedAt: string;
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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Epley estimate in kg, rounded to 2 decimals, or null when the set has no weight or not 1 to 12 reps. */
function estimated1Rm(weightKg: number | null, reps: number | null): number | null {
  if (weightKg === null || reps === null) return null;
  if (!Number.isInteger(reps) || reps < 1 || reps > EPLEY_MAX_REPS) return null;
  return round2(weightKg * (1 + reps / 30));
}

/** Parses an ISO timestamp to milliseconds, or throws WorkoutInputError. */
function parseSince(since: string): number {
  if (typeof since !== 'string' || !ISO_TIMESTAMP.test(since)) {
    throw new WorkoutInputError('The since cut-off must be an ISO timestamp.');
  }
  const ms = new Date(since).getTime();
  // Date rolls 2026-02-31 over to 2026-03-03, so check that the calendar date survives unchanged.
  const [year, month, day] = since.slice(0, 10).split('-').map(Number) as [number, number, number];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(ms) || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    throw new WorkoutInputError('The since cut-off must be an ISO timestamp.');
  }
  return ms;
}

function timeOf(iso: string): number {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/** Working sets of one exercise, with their workouts. Order is not defined here; callers sort. */
async function workingSetsOf(sql: Reader, exerciseId: string): Promise<SetRow[]> {
  const placeholders = WORKING_SET_TYPES.map(() => '?').join(', ');
  const result = await sql.execute(
    `SELECT s.id AS set_id, s.set_type, s.reps, s.weight_kg, s.created_at,
            w.id AS workout_id, w.started_at, w.created_at AS workout_created_at
       FROM workout_sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
       JOIN workouts w ON w.id = we.workout_id
      WHERE we.exercise_id = ? AND s.set_type IN (${placeholders})`,
    [exerciseId, ...WORKING_SET_TYPES],
  );
  return result.rows.map((row) => ({
    setId: String(row.set_id),
    setType: String(row.set_type),
    reps: numberOrNull(row.reps),
    weightKg: numberOrNull(row.weight_kg),
    createdAt: String(row.created_at),
    workoutId: String(row.workout_id),
    startedAt: String(row.started_at),
    workoutCreatedAt: String(row.workout_created_at),
  }));
}

/** Orders sets so that the first one is the winner of a tie: earlier created_at, then smaller id. */
function compareLoggedFirst(a: SetRow, b: SetRow): number {
  const byTime = timeOf(a.createdAt) - timeOf(b.createdAt);
  if (byTime !== 0) return byTime;
  return a.setId < b.setId ? -1 : a.setId > b.setId ? 1 : 0;
}

/**
 * Picks the best set: highest `scoreOf`, ties to the one logged first. Sets with a null score are
 * skipped. Returns null if no set has a score.
 */
function pickBest(
  rows: SetRow[],
  scoreOf: (row: SetRow) => number | null,
): { row: SetRow; score: number } | null {
  let best: { row: SetRow; score: number } | null = null;
  for (const row of rows) {
    const score = scoreOf(row);
    if (score === null) continue;
    if (
      best === null ||
      score > best.score ||
      (score === best.score && compareLoggedFirst(row, best.row) < 0)
    ) {
      best = { row, score };
    }
  }
  return best;
}

function toRecord(best: { row: SetRow; score: number } | null): PersonalRecord | null {
  if (!best) return null;
  return {
    value: best.score,
    setId: best.row.setId,
    workoutId: best.row.workoutId,
    startedAt: best.row.startedAt,
    reps: best.row.reps,
    weightKg: best.row.weightKg,
  };
}

/**
 * The personal records of an exercise: heaviest weight, most reps and best estimated 1RM. Each is null
 * when no working set can give it. Archived exercises are included.
 */
export async function getPersonalRecords(sql: Reader, exerciseId: string): Promise<PersonalRecords> {
  const id = checkExerciseId(exerciseId);
  const rows = await workingSetsOf(sql, id);
  return {
    heaviest: toRecord(pickBest(rows, (row) => row.weightKg)),
    mostReps: toRecord(pickBest(rows, (row) => row.reps)),
    bestEstimated1Rm: toRecord(pickBest(rows, (row) => estimated1Rm(row.weightKg, row.reps))),
  };
}

/**
 * One point per workout with a working set for the exercise, oldest `started_at` first, for the given
 * metric (see the file comment). Points where the metric cannot be computed are left out.
 */
export async function getProgressSeries(
  sql: Reader,
  exerciseId: string,
  options: ProgressOptions,
): Promise<ProgressPoint[]> {
  const id = checkExerciseId(exerciseId);
  if (options.metric !== 'best1Rm' && options.metric !== 'topWeight' && options.metric !== 'volume') {
    throw new WorkoutInputError('The metric must be best1Rm, topWeight or volume.');
  }
  const sinceMs = options.since === undefined ? null : parseSince(options.since);

  const rows = await workingSetsOf(sql, id);
  const byWorkout = new Map<string, SetRow[]>();
  for (const row of rows) {
    if (sinceMs !== null && timeOf(row.startedAt) < sinceMs) continue;
    const list = byWorkout.get(row.workoutId) ?? [];
    list.push(row);
    byWorkout.set(row.workoutId, list);
  }

  const points: { point: ProgressPoint; startedMs: number; createdMs: number }[] = [];
  for (const [workoutId, sets] of byWorkout) {
    const first = sets[0];
    if (!first) continue;
    let value: number | null = null;
    if (options.metric === 'best1Rm') {
      value = pickBest(sets, (row) => estimated1Rm(row.weightKg, row.reps))?.score ?? null;
    } else if (options.metric === 'topWeight') {
      value = pickBest(sets, (row) => row.weightKg)?.score ?? null;
    } else {
      value = round2(sets.reduce((sum, row) => sum + (row.weightKg ?? 0) * (row.reps ?? 0), 0));
    }
    if (value === null) continue;
    points.push({
      point: { workoutId, date: first.startedAt, value },
      startedMs: timeOf(first.startedAt),
      createdMs: timeOf(first.workoutCreatedAt),
    });
  }

  points.sort(
    (a, b) =>
      a.startedMs - b.startedMs ||
      a.createdMs - b.createdMs ||
      (a.point.workoutId < b.point.workoutId ? -1 : a.point.workoutId > b.point.workoutId ? 1 : 0),
  );
  return points.map((entry) => entry.point);
}
