import type { Migration } from './types';

/**
 * v7: `food_diary_entries`, one row per food the user logged on a day, with the amount in grams.
 * Nothing about the food is copied into the row: the food's name and per-100 g values are read from
 * the food table when the diary is read (see `src/food/diary.ts`).
 *
 * - `day` is the local calendar day as YYYY-MM-DD (the shape is checked here; the real calendar date
 *   is checked in code, because SQLite would accept 2026-02-31).
 * - `food_source` says which food table `food_id` points to. Only 'custom' exists for now. A second
 *   source needs a new migration that rebuilds this table, because SQLite cannot change a CHECK in place.
 * - `portion_label` is the optional portion name the user picked ("scoop", "piece"); NULL when none.
 * - No foreign key: the app connection does not enable SQLite foreign keys, and a food is never deleted,
 *   so the reference cannot dangle.
 *
 * The calorie goal is not stored here: it is one `app_meta` row (key `kcal_goal`), see
 * docs/decisions.md, "Ticket: food diary". The table has no migration of existing data (it is new).
 */
export const foodDiary: Migration = {
  version: 7,
  name: 'food_diary',
  async up(tx) {
    await tx.execute(
      `CREATE TABLE food_diary_entries (
         id TEXT PRIMARY KEY NOT NULL,
         day TEXT NOT NULL CHECK (length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
         food_id TEXT NOT NULL,
         food_source TEXT NOT NULL CHECK (food_source IN ('custom')),
         grams REAL NOT NULL CHECK (grams > 0 AND grams <= 5000),
         portion_label TEXT CHECK (portion_label IS NULL OR length(portion_label) <= 40),
         created_at TEXT NOT NULL
       ) STRICT`,
    );
    await tx.execute('CREATE INDEX food_diary_entries_day ON food_diary_entries (day)');
  },
};
