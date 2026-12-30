import type { Migration } from './types';

/**
 * v4: workout logging. A workout is a session on a date; it has ordered exercises (`workout_exercises`),
 * and each exercise has ordered sets (`workout_sets`). The same exercise may appear more than once in a
 * workout, so `workout_exercises` has its own id and only `(workout_id, position)` is unique.
 *
 * Weights are stored in kg (`weight_kg`). The value and unit the user entered are kept too
 * (`entered_weight`, `entered_unit`), and are all NULL when a set has no weight. The per-type rules in
 * the last CHECK are the same as in `src/workouts/logging.ts`, which gives readable errors; the database
 * refuses a value outside those bounds, a missing required value, or a unit that does not match the weight. `exercise_id` has no cascade: exercises are archived, never deleted.
 *
 * The app connection does not enable SQLite foreign keys, so the cascades here do not run in the app.
 * `src/workouts/logging.ts` deletes the children itself where it deletes anything (only one set).
 */
export const workoutLogging: Migration = {
  version: 4,
  name: 'workout_logging',
  async up(tx) {
    await tx.execute(
      `CREATE TABLE workouts (
         id TEXT PRIMARY KEY NOT NULL,
         started_at TEXT NOT NULL,
         finished_at TEXT,
         note TEXT CHECK (note IS NULL OR length(note) <= 500),
         created_at TEXT NOT NULL
       ) STRICT`,
    );
    await tx.execute(
      `CREATE TABLE workout_exercises (
         id TEXT PRIMARY KEY NOT NULL,
         workout_id TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
         position INTEGER NOT NULL CHECK (position >= 0),
         exercise_id TEXT NOT NULL REFERENCES exercises(id),
         created_at TEXT NOT NULL,
         UNIQUE (workout_id, position)
       ) STRICT`,
    );
    await tx.execute(
      `CREATE TABLE workout_sets (
         id TEXT PRIMARY KEY NOT NULL,
         workout_exercise_id TEXT NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
         position INTEGER NOT NULL CHECK (position >= 0),
         set_type TEXT NOT NULL CHECK (set_type IN ('normal', 'warmup', 'dropset', 'failure', 'bodyweight', 'timed', 'amrap')),
         reps INTEGER CHECK (reps IS NULL OR reps BETWEEN 0 AND 1000),
         weight_kg REAL CHECK (weight_kg IS NULL OR weight_kg BETWEEN 0 AND 1000),
         entered_weight REAL CHECK (entered_weight IS NULL OR entered_weight BETWEEN 0 AND 1000),
         entered_unit TEXT CHECK (entered_unit IS NULL OR entered_unit IN ('kg', 'lbs')),
         duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 86400),
         completed_at TEXT NOT NULL,
         created_at TEXT NOT NULL,
         UNIQUE (workout_exercise_id, position),
         CHECK ((weight_kg IS NULL) = (entered_weight IS NULL)),
         CHECK ((entered_weight IS NULL) = (entered_unit IS NULL)),
         CHECK (
           CASE set_type
             WHEN 'timed' THEN reps IS NULL AND duration_seconds IS NOT NULL
             WHEN 'bodyweight' THEN reps IS NOT NULL AND duration_seconds IS NULL
             ELSE reps IS NOT NULL AND weight_kg IS NOT NULL AND duration_seconds IS NULL
           END
         )
       ) STRICT`,
    );
  },
};
