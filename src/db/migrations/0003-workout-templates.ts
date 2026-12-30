import type { Migration } from './types';

/**
 * v3: workout templates. A template is a named, ordered list of exercises with a target number
 * of sets each. Templates are not history, so they are hard-deleted; the workouts logged from a
 * template will keep their own copy of the list (a later ticket adds the workout tables).
 *
 * `position` runs 0..49, so the CHECK also enforces the 50-exercise limit. The primary key
 * (template_id, position) and the unique (template_id, exercise_id) keep one row per slot and no
 * exercise twice. `exercise_id` has no cascade: exercises are archived, never deleted.
 * The limits are checked again in `src/workouts/templates.ts`, which gives readable errors.
 */
export const workoutTemplates: Migration = {
  version: 3,
  name: 'workout_templates',
  async up(tx) {
    await tx.execute(
      `CREATE TABLE workout_templates (
         id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL
       ) STRICT`,
    );
    await tx.execute(
      `CREATE TABLE workout_template_exercises (
         template_id TEXT NOT NULL REFERENCES workout_templates(id) ON DELETE CASCADE,
         position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 49),
         exercise_id TEXT NOT NULL REFERENCES exercises(id),
         target_sets INTEGER NOT NULL CHECK (target_sets BETWEEN 1 AND 20),
         PRIMARY KEY (template_id, position),
         UNIQUE (template_id, exercise_id)
       ) STRICT`,
    );
  },
};
