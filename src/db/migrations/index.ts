/**
 * Every schema migration, in order. To add one: create `NNNN-<name>.ts` with the next
 * version number and append it here. Never edit, reorder or remove a migration that has
 * shipped; `validateMigrations` (and its test) checks that versions run 1, 2, 3, … with
 * no gaps or duplicates.
 */
import { appMeta } from './0001-app-meta';
import { exercises } from './0002-exercises';
import { workoutTemplates } from './0003-workout-templates';
import { workoutLogging } from './0004-workout-logging';
import { supersetGroup } from './0005-superset-group';
import { customFoods } from './0006-custom-foods';
import { foodDiary } from './0007-food-diary';
import { mealPresets } from './0008-meal-presets';
import type { Migration } from './types';

export type { Migration } from './types';

export const MIGRATIONS: readonly Migration[] = [
  appMeta,
  exercises,
  workoutTemplates,
  workoutLogging,
  supersetGroup,
  customFoods,
  foodDiary,
  mealPresets,
];

/** The schema version this app writes: the version of the last migration. */
export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
