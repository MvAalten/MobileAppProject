import type { Migration } from './types';

/**
 * v5: supersets. A superset is a label on two or more consecutive exercise entries of one workout
 * (`workout_exercises`), done back to back. `superset_group` holds the group id, which is per workout
 * and a small positive integer; NULL means the entry is in no superset. The column is the only change:
 * no set, entry or workout is touched, and existing rows get NULL.
 *
 * The rules (2 to 6 entries, consecutive, no entry in two groups) are checked in
 * `src/workouts/supersets.ts`. The CHECK here only refuses a group id below 1.
 */
export const supersetGroup: Migration = {
  version: 5,
  name: 'superset_group',
  async up(tx) {
    await tx.execute(
      'ALTER TABLE workout_exercises ADD COLUMN superset_group INTEGER CHECK (superset_group IS NULL OR superset_group >= 1)',
    );
  },
};
