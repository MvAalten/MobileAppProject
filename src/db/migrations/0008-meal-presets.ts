import type { Migration } from './types';

/**
 * v8: `meal_presets` and `meal_preset_items`. A meal preset is a named list of custom foods, each with
 * grams and an optional portion label, that the user logs to a day in one tap (`src/food/presets.ts`).
 *
 * - `name` is 1 to 80 characters (trimmed and NUL-checked in code). `archived` is the only way a preset
 *   leaves the list: presets are never hard-deleted.
 * - An item has `position` 0 to 49, unique per preset, so the order is stored and a preset has at most
 *   50 items. `food_source` has the same CHECK as the diary (only 'custom'); a second source needs a
 *   migration that rebuilds the table.
 * - No foreign keys, as in the diary: the app does not enable SQLite foreign keys, and a food is never
 *   deleted. A preset row is never deleted, so its items cannot dangle either.
 *
 * Nothing here is copied from the foods: names and values are read from `custom_foods` when a preset is read.
 */
export const mealPresets: Migration = {
  version: 8,
  name: 'meal_presets',
  async up(tx) {
    await tx.execute(
      `CREATE TABLE meal_presets (
         id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
         archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL
       ) STRICT`,
    );
    await tx.execute(
      `CREATE TABLE meal_preset_items (
         id TEXT PRIMARY KEY NOT NULL,
         preset_id TEXT NOT NULL,
         position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 49),
         food_id TEXT NOT NULL,
         food_source TEXT NOT NULL CHECK (food_source IN ('custom')),
         grams REAL NOT NULL CHECK (grams > 0 AND grams <= 5000),
         portion_label TEXT NULL CHECK (portion_label IS NULL OR length(portion_label) <= 40),
         UNIQUE (preset_id, position)
       ) STRICT`,
    );
  },
};
