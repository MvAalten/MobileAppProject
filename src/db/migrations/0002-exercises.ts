import { insertExerciseSeed } from '@/exercises/seed';

import type { Migration } from './types';

/**
 * v2: the `exercises` table (the lifting library) and the bundled free-exercise-db library.
 * Muscles are stored as JSON arrays of names. `archived` is 0 or 1; rows are archived, never
 * deleted, so history keeps its exercise. The library is inserted in this same transaction;
 * `insertExerciseSeed` ignores existing ids, so running it again adds nothing.
 */
export const exercises: Migration = {
  version: 2,
  name: 'exercises',
  async up(tx) {
    await tx.execute(
      `CREATE TABLE exercises (
         id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL,
         category TEXT NOT NULL,
         primary_muscles TEXT NOT NULL,
         secondary_muscles TEXT NOT NULL,
         equipment TEXT NOT NULL,
         instructions TEXT NOT NULL,
         source TEXT NOT NULL,
         archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
         created_at TEXT NOT NULL
       ) STRICT`,
    );
    await insertExerciseSeed(tx, new Date().toISOString());
  },
};
