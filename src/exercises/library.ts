/**
 * Read API for the exercise library, used by the lifting screens. Pass the app connection
 * (`(await getDatabase()).connection`); the functions only read.
 * Archived exercises are left out of `listExercises` and `searchExercises`. `getExercise`
 * returns them too, with `archived: true`, so old workouts can still show their exercise.
 */
import type { Database } from '@/db';

type Sql = Pick<Database['connection'], 'execute'>;

export type Exercise = {
  id: string;
  name: string;
  category: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipment: string;
  instructions: string;
  source: string;
  archived: boolean;
  createdAt: string;
};

const COLUMNS = `id, name, category, primary_muscles, secondary_muscles, equipment,
  instructions, source, archived, created_at`;

function stringList(value: unknown, column: string): string[] {
  let parsed: unknown = null;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      // Fall through to the named error below; the JSON text itself is not repeated.
    }
  }
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
    throw new Error(`exercises.${column} holds something other than a list of names.`);
  }
  return parsed;
}

function text(value: unknown, column: string): string {
  if (typeof value !== 'string') throw new Error(`exercises.${column} is not text.`);
  return value;
}

function toExercise(row: Record<string, unknown>): Exercise {
  return {
    id: text(row.id, 'id'),
    name: text(row.name, 'name'),
    category: text(row.category, 'category'),
    primaryMuscles: stringList(row.primary_muscles, 'primary_muscles'),
    secondaryMuscles: stringList(row.secondary_muscles, 'secondary_muscles'),
    equipment: text(row.equipment, 'equipment'),
    instructions: text(row.instructions, 'instructions'),
    source: text(row.source, 'source'),
    archived: row.archived === 1,
    createdAt: text(row.created_at, 'created_at'),
  };
}

/** All exercises that are not archived, by name. */
export async function listExercises(sql: Sql): Promise<Exercise[]> {
  const result = await sql.execute(
    `SELECT ${COLUMNS} FROM exercises WHERE archived = 0 ORDER BY name COLLATE NOCASE, id`,
  );
  return result.rows.map(toExercise);
}

/**
 * Non-archived exercises whose name contains `query` (ignoring case for ASCII letters).
 * `%`, `_` and `\` are matched literally. An empty query returns the whole list.
 */
export async function searchExercises(sql: Sql, query: string): Promise<Exercise[]> {
  const term = query.trim();
  if (term === '') return listExercises(sql);
  const escaped = term.replace(/[\\%_]/g, (char) => `\\${char}`);
  const result = await sql.execute(
    `SELECT ${COLUMNS} FROM exercises
     WHERE archived = 0 AND name LIKE ? ESCAPE '\\'
     ORDER BY name COLLATE NOCASE, id`,
    [`%${escaped}%`],
  );
  return result.rows.map(toExercise);
}

/** One exercise by id, archived or not; null if there is no such id. */
export async function getExercise(sql: Sql, id: string): Promise<Exercise | null> {
  const result = await sql.execute(`SELECT ${COLUMNS} FROM exercises WHERE id = ?`, [id]);
  const row = result.rows[0];
  return row ? toExercise(row) : null;
}
