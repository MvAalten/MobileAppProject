/**
 * The workout history list: every workout, newest first, one page at a time, with the names of its
 * exercises and the counts. Reads the workout tables only (migrations 0004 and 0005); no schema change.
 *
 * Order: `started_at` as an instant, newest first, then `created_at`, then `id`. Equal start times
 * therefore keep a stable order.
 *
 * `from` and `to` are ISO timestamps compared as instants, both inclusive: a workout is listed when
 * `from <= startedAt <= to`. Each is checked and normalised by `toIsoInstant`, so `+01:00` and `Z`
 * forms name the same moment. A workout whose `started_at` does not parse as an instant never matches
 * a `from` or `to` filter.
 *
 * Paging: `limit` is 1 to 100 (default 20), `offset` a whole number, 0 or more. `nextOffset` is the
 * offset of the next page, or null when no rows follow the page.
 *
 * Exercise names are read from `exercises` now, so a renamed exercise shows its current name. An
 * archived exercise is listed with `archived: true`.
 */
import type { Database } from '@/db';
import { WorkoutInputError } from './errors';
import { toIsoInstant } from './instants';

type Reader = Pick<Database['connection'], 'execute'>;

export const HISTORY_DEFAULT_LIMIT = 20;
export const HISTORY_MAX_LIMIT = 100;

export type HistoryListOptions = {
  /** ISO timestamp: keep workouts started at or after this instant. */
  from?: string;
  /** ISO timestamp: keep workouts started at or before this instant. */
  to?: string;
  /** 1 to 100, default 20. */
  limit?: number;
  /** 0 or more, default 0. */
  offset?: number;
};

export type HistoryExercise = {
  name: string;
  archived: boolean;
};

export type WorkoutHistoryItem = {
  id: string;
  startedAt: string;
  /** Null while the workout is open. */
  finishedAt: string | null;
  note: string | null;
  exerciseCount: number;
  setCount: number;
  /** The exercises of the workout in order, with their current names. */
  exercises: HistoryExercise[];
};

export type WorkoutHistoryPage = {
  workouts: WorkoutHistoryItem[];
  /** The offset to pass for the next page, or null when there are no more workouts. */
  nextOffset: number | null;
};

function checkLimit(limit: unknown): number {
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > HISTORY_MAX_LIMIT) {
    throw new WorkoutInputError(`Limit must be a whole number from 1 to ${HISTORY_MAX_LIMIT}.`);
  }
  return limit;
}

function checkOffset(offset: unknown): number {
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
    throw new WorkoutInputError('Offset must be a whole number, 0 or more.');
  }
  return offset;
}

export async function listWorkoutHistory(sql: Reader, options: HistoryListOptions = {}): Promise<WorkoutHistoryPage> {
  const limit = options.limit === undefined ? HISTORY_DEFAULT_LIMIT : checkLimit(options.limit);
  const offset = options.offset === undefined ? 0 : checkOffset(options.offset);
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (options.from !== undefined) {
    conditions.push('julianday(w.started_at) >= julianday(?)');
    params.push(toIsoInstant(options.from, 'The from date'));
  }
  if (options.to !== undefined) {
    conditions.push('julianday(w.started_at) <= julianday(?)');
    params.push(toIsoInstant(options.to, 'The to date'));
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // One extra row tells whether another page exists.
  const page = await sql.execute(
    `SELECT w.id, w.started_at, w.finished_at, w.note,
            (SELECT count(*) FROM workout_exercises we WHERE we.workout_id = w.id) AS exercise_count,
            (SELECT count(*) FROM workout_sets s
               JOIN workout_exercises we2 ON we2.id = s.workout_exercise_id
              WHERE we2.workout_id = w.id) AS set_count
       FROM workouts w
       ${where}
      ORDER BY julianday(w.started_at) DESC, w.created_at DESC, w.id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit + 1, offset],
  );
  const hasMore = page.rows.length > limit;
  const rows = page.rows.slice(0, limit);
  const ids = rows.map((row) => String(row.id));

  const exercisesByWorkout = new Map<string, HistoryExercise[]>();
  if (ids.length > 0) {
    const entries = await sql.execute(
      `SELECT we.workout_id, x.name, x.archived
         FROM workout_exercises we
         LEFT JOIN exercises x ON x.id = we.exercise_id
        WHERE we.workout_id IN (${ids.map(() => '?').join(', ')})
        ORDER BY we.workout_id, we.position`,
      ids,
    );
    for (const entry of entries.rows) {
      if (typeof entry.name !== 'string') {
        throw new Error('A workout refers to an exercise that does not exist.');
      }
      const key = String(entry.workout_id);
      const list = exercisesByWorkout.get(key) ?? [];
      list.push({ name: entry.name, archived: entry.archived === 1 });
      exercisesByWorkout.set(key, list);
    }
  }

  return {
    workouts: rows.map((row) => {
      const id = String(row.id);
      return {
        id,
        startedAt: String(row.started_at),
        finishedAt: row.finished_at === null ? null : String(row.finished_at),
        note: row.note === null ? null : String(row.note),
        exerciseCount: Number(row.exercise_count),
        setCount: Number(row.set_count),
        exercises: exercisesByWorkout.get(id) ?? [],
      };
    }),
    nextOffset: hasMore ? offset + limit : null,
  };
}
