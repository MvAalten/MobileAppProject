/**
 * Write API for the exercise library: the user's own exercises, and archiving any exercise.
 *
 * An exercise is never hard-deleted. "Delete" archives it (`archiveExercise`), so workouts that
 * use it keep their exercise; archived rows are hidden from the pickers by `library.ts`. There is
 * no delete function in this module, and a test checks that none is exported.
 *
 * Custom rows get `source = 'custom'` and an id `custom-` + 32 hex characters (128 random bits
 * from the platform CSPRNG, see `deviceCrypto`). Seeded rows can be archived and unarchived, but
 * never edited here.
 */
import { deviceCrypto } from '@/platform';
import type { Database } from '@/db';

import { getExercise } from './library';
import { EXERCISE_SEED } from './seed';

type Sql = Pick<Database['connection'], 'execute'>;

/** Source value stored with user-created rows. */
export const CUSTOM_SOURCE = 'custom';
/** Prefix of every custom id. */
export const CUSTOM_ID_PREFIX = 'custom-';

export const NAME_MAX_LENGTH = 80;
export const INSTRUCTIONS_MAX_LENGTH = 4000;
/** Free-text muscle or equipment names (anything not in the seed vocabulary). */
export const FREE_TEXT_MAX_LENGTH = 40;
export const MAX_MUSCLES_PER_LIST = 10;

/** Thrown for input that breaks the rules above; the message names the field, never the value. */
export class ExerciseInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExerciseInputError';
  }
}

/** Thrown when an id does not exist. (A seeded row passed to `updateCustomExercise` gets `ExerciseNotCustomError`.) */
export class ExerciseNotFoundError extends Error {
  constructor(id: string) {
    super(`No exercise with id ${id}.`);
    this.name = 'ExerciseNotFoundError';
  }
}

export class ExerciseNotCustomError extends Error {
  constructor(id: string) {
    super(`Exercise ${id} is not a custom exercise, so it cannot be edited.`);
    this.name = 'ExerciseNotCustomError';
  }
}

export type CustomExerciseInput = {
  name: string;
  category: string;
  primaryMuscles: string[];
  secondaryMuscles?: string[];
  equipment: string;
  /** Optional steps, newline-separated. */
  instructions?: string;
};

/** Seed vocabulary: the same categories, muscles and equipment the bundled library uses. */
export const EXERCISE_CATEGORIES: readonly string[] = [
  ...new Set(EXERCISE_SEED.exercises.map((e) => e.category)),
].sort();
export const MUSCLE_NAMES: readonly string[] = [
  ...new Set(EXERCISE_SEED.exercises.flatMap((e) => [...e.primaryMuscles, ...e.secondaryMuscles])),
].sort();
export const EQUIPMENT_NAMES: readonly string[] = [
  ...new Set(EXERCISE_SEED.exercises.map((e) => e.equipment)),
].sort();

/** Source of the random 128-bit id suffix. Tests replace it; the app uses the platform CSPRNG. */
export type RandomBytes = (count: number) => Promise<Uint8Array>;

export type CreateOptions = {
  randomBytes?: RandomBytes;
  /** ISO timestamp for `created_at`; defaults to now. */
  now?: string;
};

function codePointLength(text: string): number {
  return [...text].length;
}

function checkName(name: unknown): string {
  if (typeof name !== 'string') throw new ExerciseInputError('Name must be text.');
  const trimmed = name.trim();
  if (trimmed === '') throw new ExerciseInputError('Name must not be empty.');
  if (codePointLength(trimmed) > NAME_MAX_LENGTH) {
    throw new ExerciseInputError(`Name must be at most ${NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

function checkCategory(category: unknown): string {
  if (typeof category !== 'string' || !EXERCISE_CATEGORIES.includes(category)) {
    throw new ExerciseInputError('Category is not one of the library categories.');
  }
  return category;
}

/** Muscles and equipment: trimmed, lower-cased (the seed vocabulary is lower-case), free text allowed. */
function checkTerm(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new ExerciseInputError(`${field} must be text.`);
  const term = value.trim().toLowerCase();
  if (term === '') throw new ExerciseInputError(`${field} must not be empty.`);
  if (codePointLength(term) > FREE_TEXT_MAX_LENGTH) {
    throw new ExerciseInputError(`${field} must be at most ${FREE_TEXT_MAX_LENGTH} characters.`);
  }
  return term;
}

function checkTermList(values: unknown, field: string, minimum: number): string[] {
  if (!Array.isArray(values)) throw new ExerciseInputError(`${field} must be a list.`);
  const terms = [...new Set(values.map((v) => checkTerm(v, field)))];
  if (terms.length < minimum) throw new ExerciseInputError(`${field} needs at least ${minimum} entry.`);
  if (terms.length > MAX_MUSCLES_PER_LIST) {
    throw new ExerciseInputError(`${field} may have at most ${MAX_MUSCLES_PER_LIST} entries.`);
  }
  return terms;
}

function checkInstructions(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ExerciseInputError('Instructions must be text.');
  const trimmed = value.trim();
  if (codePointLength(trimmed) > INSTRUCTIONS_MAX_LENGTH) {
    throw new ExerciseInputError(`Instructions must be at most ${INSTRUCTIONS_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

/** Validates and normalises the whole input; throws `ExerciseInputError` on the first problem. */
export function validateCustomExercise(input: CustomExerciseInput) {
  const primaryMuscles = checkTermList(input.primaryMuscles, 'Primary muscles', 1);
  const secondaryMuscles = input.secondaryMuscles === undefined
    ? []
    : checkTermList(input.secondaryMuscles, 'Secondary muscles', 0);
  if (secondaryMuscles.some((muscle) => primaryMuscles.includes(muscle))) {
    throw new ExerciseInputError('A muscle cannot be both primary and secondary.');
  }
  return {
    name: checkName(input.name),
    category: checkCategory(input.category),
    primaryMuscles,
    secondaryMuscles,
    equipment: checkTerm(input.equipment, 'Equipment'),
    instructions: checkInstructions(input.instructions),
  };
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new custom id: `custom-` + 32 lower-case hex characters from 16 random bytes. */
export async function newCustomExerciseId(randomBytes: RandomBytes = deviceCrypto.randomBytes): Promise<string> {
  const bytes = await randomBytes(16);
  if (bytes.length !== 16) throw new Error('Random source did not return 16 bytes.');
  return `${CUSTOM_ID_PREFIX}${hex(bytes)}`;
}

/** Creates a custom, non-archived exercise and returns its id. */
export async function createCustomExercise(
  sql: Sql,
  input: CustomExerciseInput,
  options: CreateOptions = {},
): Promise<string> {
  const row = validateCustomExercise(input);
  const id = await newCustomExerciseId(options.randomBytes);
  await sql.execute(
    `INSERT INTO exercises
       (id, name, category, primary_muscles, secondary_muscles, equipment, instructions, source, archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [
      id,
      row.name,
      row.category,
      JSON.stringify(row.primaryMuscles),
      JSON.stringify(row.secondaryMuscles),
      row.equipment,
      row.instructions,
      CUSTOM_SOURCE,
      options.now ?? new Date().toISOString(),
    ],
  );
  return id;
}

/**
 * Replaces the editable fields of a custom exercise. Only rows with `source = 'custom'` can be
 * changed; the archived flag is not touched (use `archiveExercise` / `unarchiveExercise`).
 */
export async function updateCustomExercise(
  sql: Sql,
  id: string,
  input: CustomExerciseInput,
): Promise<void> {
  const existing = await getExercise(sql, id);
  if (!existing) throw new ExerciseNotFoundError(id);
  if (existing.source !== CUSTOM_SOURCE) throw new ExerciseNotCustomError(id);
  const row = validateCustomExercise(input);
  await sql.execute(
    `UPDATE exercises
        SET name = ?, category = ?, primary_muscles = ?, secondary_muscles = ?, equipment = ?, instructions = ?
      WHERE id = ? AND source = 'custom'`,
    [
      row.name,
      row.category,
      JSON.stringify(row.primaryMuscles),
      JSON.stringify(row.secondaryMuscles),
      row.equipment,
      row.instructions,
      id,
    ],
  );
}

async function setArchived(sql: Sql, id: string, archived: 0 | 1): Promise<void> {
  const existing = await getExercise(sql, id);
  if (!existing) throw new ExerciseNotFoundError(id);
  await sql.execute('UPDATE exercises SET archived = ? WHERE id = ?', [archived, id]);
}

/** Hides an exercise from pickers. Works for seeded and custom rows; never deletes. */
export function archiveExercise(sql: Sql, id: string): Promise<void> {
  return setArchived(sql, id, 1);
}

/** Shows an archived exercise in pickers again. */
export function unarchiveExercise(sql: Sql, id: string): Promise<void> {
  return setArchived(sql, id, 0);
}
