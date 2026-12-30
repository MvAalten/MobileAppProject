/**
 * Workout templates: a named, ordered list of exercises, each with a target number of sets.
 * Schema: migration 0003 (`workout_templates`, `workout_template_exercises`).
 *
 * Templates are not history, so `deleteTemplate` hard-deletes the template and its list. It
 * never touches exercises. Workouts logged from a template keep their own copy of the list
 * (added with the workout tables), so they are not affected.
 *
 * Exercises referenced by a template may be archived; `getTemplate` still lists them, with
 * `archived: true`. An exercise must exist when it is added to a template.
 *
 * The app connection does not enable SQLite foreign keys, so the cascade in the schema does not
 * run here. `deleteTemplate` therefore deletes the list rows explicitly, in the same transaction.
 */
import { deviceCrypto } from '@/platform';
import type { Database } from '@/db';
import type { RandomBytes } from '@/exercises/write';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;

export const TEMPLATE_ID_PREFIX = 'tpl-';
export const TEMPLATE_NAME_MAX_LENGTH = 80;
export const TEMPLATE_MAX_EXERCISES = 50;
export const TARGET_SETS_MIN = 1;
export const TARGET_SETS_MAX = 20;

/** Thrown for input that breaks the rules above; the message names the field, never the value. */
export class TemplateInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateInputError';
  }
}

/** Thrown when a template id does not exist. */
export class TemplateNotFoundError extends Error {
  constructor(id: string) {
    super(`No workout template with id ${id}.`);
    this.name = 'TemplateNotFoundError';
  }
}

export type TemplateExerciseInput = {
  exerciseId: string;
  targetSets: number;
};

export type TemplateExercise = {
  position: number;
  exerciseId: string;
  /** The exercise's current name. */
  name: string;
  archived: boolean;
  targetSets: number;
};

export type WorkoutTemplate = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  exercises: TemplateExercise[];
};

export type TemplateSummary = {
  id: string;
  name: string;
  exerciseCount: number;
  createdAt: string;
  updatedAt: string;
};

export type TemplateOptions = {
  /** Random source for new ids; tests replace it, the app uses the platform CSPRNG. */
  randomBytes?: RandomBytes;
  /** ISO timestamp for `created_at` / `updated_at`; defaults to now. */
  now?: string;
};

function codePointLength(text: string): number {
  return [...text].length;
}

/** Trims and checks a template name: 1 to 80 characters (code points). */
export function validateTemplateName(name: unknown): string {
  if (typeof name !== 'string') throw new TemplateInputError('Name must be text.');
  const trimmed = name.trim();
  if (trimmed === '') throw new TemplateInputError('Name must not be empty.');
  // SQLite's length() stops at a NUL, so a name with one would fail the table's CHECK with a raw error.
  if (trimmed.includes('\u0000')) throw new TemplateInputError('Name must not contain control characters.');
  if (codePointLength(trimmed) > TEMPLATE_NAME_MAX_LENGTH) {
    throw new TemplateInputError(`Name must be at most ${TEMPLATE_NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

/** Checks the list: at most 50 entries, target sets 1 to 20 (whole numbers), no exercise twice. */
export function validateTemplateExercises(
  items: unknown,
): TemplateExerciseInput[] {
  if (!Array.isArray(items)) throw new TemplateInputError('Exercises must be a list.');
  if (items.length > TEMPLATE_MAX_EXERCISES) {
    throw new TemplateInputError(`A template may have at most ${TEMPLATE_MAX_EXERCISES} exercises.`);
  }
  const seen = new Set<string>();
  return items.map((item, index) => {
    const entry = item as Partial<TemplateExerciseInput> | null;
    if (typeof entry !== 'object' || entry === null) {
      throw new TemplateInputError(`Exercise at position ${index} must be an object.`);
    }
    if (typeof entry.exerciseId !== 'string' || entry.exerciseId === '') {
      throw new TemplateInputError(`Exercise at position ${index} needs an exerciseId.`);
    }
    if (
      typeof entry.targetSets !== 'number' ||
      !Number.isInteger(entry.targetSets) ||
      entry.targetSets < TARGET_SETS_MIN ||
      entry.targetSets > TARGET_SETS_MAX
    ) {
      throw new TemplateInputError(
        `Target sets must be a whole number from ${TARGET_SETS_MIN} to ${TARGET_SETS_MAX}.`,
      );
    }
    if (seen.has(entry.exerciseId)) {
      throw new TemplateInputError('The same exercise may not appear twice in a template.');
    }
    seen.add(entry.exerciseId);
    return { exerciseId: entry.exerciseId, targetSets: entry.targetSets };
  });
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new template id: `tpl-` + 32 lower-case hex characters from 16 random bytes. */
export async function newTemplateId(randomBytes: RandomBytes = deviceCrypto.randomBytes): Promise<string> {
  const bytes = await randomBytes(16);
  if (bytes.length !== 16) throw new Error('Random source did not return 16 bytes.');
  return `${TEMPLATE_ID_PREFIX}${hex(bytes)}`;
}

async function requireTemplate(sql: Pick<Sql, 'execute'>, id: string): Promise<void> {
  const result = await sql.execute('SELECT id FROM workout_templates WHERE id = ?', [id]);
  if (result.rows.length === 0) throw new TemplateNotFoundError(id);
}

/** Creates a template with an empty exercise list and returns its id. */
export async function createTemplate(
  sql: Sql,
  name: string,
  options: TemplateOptions = {},
): Promise<string> {
  const trimmed = validateTemplateName(name);
  const id = await newTemplateId(options.randomBytes);
  const now = options.now ?? new Date().toISOString();
  await sql.execute(
    'INSERT INTO workout_templates (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
    [id, trimmed, now, now],
  );
  return id;
}

/** Changes the name of a template and bumps `updated_at`. */
export async function renameTemplate(
  sql: Sql,
  id: string,
  name: string,
  options: TemplateOptions = {},
): Promise<void> {
  const trimmed = validateTemplateName(name);
  await requireTemplate(sql, id);
  await sql.execute('UPDATE workout_templates SET name = ?, updated_at = ? WHERE id = ?', [
    trimmed,
    options.now ?? new Date().toISOString(),
    id,
  ]);
}

/**
 * Replaces the whole exercise list of a template in one transaction. Positions become 0..n-1 in
 * the order given. Every exercise must exist (archived is fine). An empty list is allowed. If
 * anything is wrong, nothing changes.
 */
export async function setTemplateExercises(
  sql: Sql,
  id: string,
  items: TemplateExerciseInput[],
  options: TemplateOptions = {},
): Promise<void> {
  const now = options.now ?? new Date().toISOString();
  await sql.transaction(async (tx) => {
    await requireTemplate(tx, id);
    const entries = validateTemplateExercises(items);
    for (const [position, entry] of entries.entries()) {
      const found = await tx.execute('SELECT id FROM exercises WHERE id = ?', [entry.exerciseId]);
      if (found.rows.length === 0) {
        throw new TemplateInputError(`Exercise at position ${position} does not exist.`);
      }
    }
    await tx.execute('DELETE FROM workout_template_exercises WHERE template_id = ?', [id]);
    for (const [position, entry] of entries.entries()) {
      await tx.execute(
        `INSERT INTO workout_template_exercises (template_id, position, exercise_id, target_sets)
         VALUES (?, ?, ?, ?)`,
        [id, position, entry.exerciseId, entry.targetSets],
      );
    }
    await tx.execute('UPDATE workout_templates SET updated_at = ? WHERE id = ?', [now, id]);
  });
}

/** All templates, by name. `exerciseCount` is the length of each list. */
export async function listTemplates(sql: Pick<Sql, 'execute'>): Promise<TemplateSummary[]> {
  const result = await sql.execute(
    `SELECT t.id, t.name, t.created_at, t.updated_at,
            (SELECT count(*) FROM workout_template_exercises e WHERE e.template_id = t.id) AS exercise_count
       FROM workout_templates t
      ORDER BY t.name COLLATE NOCASE, t.id`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    exerciseCount: Number(row.exercise_count),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));
}

/** One template with its exercises in order, or null if there is no such id. */
export async function getTemplate(sql: Pick<Sql, 'execute'>, id: string): Promise<WorkoutTemplate | null> {
  const header = await sql.execute(
    'SELECT id, name, created_at, updated_at FROM workout_templates WHERE id = ?',
    [id],
  );
  const row = header.rows[0];
  if (!row) return null;
  const list = await sql.execute(
    `SELECT e.position, e.exercise_id, e.target_sets, x.name, x.archived
       FROM workout_template_exercises e
       LEFT JOIN exercises x ON x.id = e.exercise_id
      WHERE e.template_id = ?
      ORDER BY e.position`,
    [id],
  );
  return {
    id: String(row.id),
    name: String(row.name),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    exercises: list.rows.map((item) => {
      if (typeof item.name !== 'string') {
        throw new Error('A template refers to an exercise that does not exist.');
      }
      return {
        position: Number(item.position),
        exerciseId: String(item.exercise_id),
        name: item.name,
        archived: item.archived === 1,
        targetSets: Number(item.target_sets),
      };
    }),
  };
}

/**
 * Deletes a template and its exercise list. Exercises are not touched. Logged workouts are not
 * touched either: they keep their own copy of the list.
 */
export async function deleteTemplate(sql: Sql, id: string): Promise<void> {
  await sql.transaction(async (tx) => {
    await requireTemplate(tx, id);
    await tx.execute('DELETE FROM workout_template_exercises WHERE template_id = ?', [id]);
    await tx.execute('DELETE FROM workout_templates WHERE id = ?', [id]);
  });
}
