/**
 * Supersets: a label on two or more consecutive exercise entries of one workout that are done back to
 * back. Schema: migration 0005 (`workout_exercises.superset_group`). A group is a label only: it never
 * changes a set, an entry's exercise or a workout. The only thing it can change is an entry's position,
 * and only within the run of entries it groups (see `setSuperset`).
 *
 * Rules, checked in one transaction:
 * - 2 to 6 entries, each named once, all from the same workout.
 * - No entry may already be in a group. Such an entry is refused, never moved.
 * - The entries must occupy a run of consecutive positions (no other entry in between).
 *
 * Group ids are per workout: the next id is MAX(superset_group) + 1 in that workout, read inside the
 * transaction. An id freed by `clearSuperset` can therefore come back once it is the highest one.
 */
import type { Database } from '@/db';
import {
  WorkoutExerciseNotFoundError,
  WorkoutInputError,
  WorkoutNotFoundError,
} from './logging';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Sql, 'execute'>;

export const SUPERSET_MIN_ENTRIES = 2;
export const SUPERSET_MAX_ENTRIES = 6;

export type SupersetGroup = {
  group: number;
  /** The entries of the group, in position order. */
  workoutExerciseIds: string[];
};

function checkEntryIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) throw new WorkoutInputError('A superset needs a list of workout exercise ids.');
  if (ids.length < SUPERSET_MIN_ENTRIES || ids.length > SUPERSET_MAX_ENTRIES) {
    throw new WorkoutInputError(
      `A superset has ${SUPERSET_MIN_ENTRIES} to ${SUPERSET_MAX_ENTRIES} exercises; this has ${ids.length}.`,
    );
  }
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string' || id === '') {
      throw new WorkoutInputError('A superset entry must be given as a workout exercise id.');
    }
    if (seen.has(id)) throw new WorkoutInputError('The same exercise entry cannot appear twice in a superset.');
    seen.add(id);
  }
  return ids as string[];
}

async function requireWorkoutRow(sql: Reader, workoutId: string): Promise<void> {
  const result = await sql.execute('SELECT id FROM workouts WHERE id = ?', [workoutId]);
  if (result.rows.length === 0) throw new WorkoutNotFoundError(workoutId);
}

/**
 * Puts the given entries into one new superset group and returns its id. The entries must be given
 * in the order they are done in; they take a run of positions starting at the lowest position they
 * already hold, in that order. Entries outside the run do not move. Other rules: see the file comment.
 * Sets, entries' exercises and workouts are not changed. If anything is refused, nothing changes.
 */
export async function setSuperset(sql: Sql, workoutId: string, workoutExerciseIds: string[]): Promise<number> {
  const ids = checkEntryIds(workoutExerciseIds);
  let group = 0;
  await sql.transaction(async (tx) => {
    await requireWorkoutRow(tx, workoutId);

    const found = new Map<string, { workoutId: string; position: number; group: unknown }>();
    for (const id of ids) {
      const result = await tx.execute(
        'SELECT workout_id, position, superset_group FROM workout_exercises WHERE id = ?',
        [id],
      );
      const row = result.rows[0];
      if (!row) throw new WorkoutExerciseNotFoundError(id);
      found.set(id, {
        workoutId: String(row.workout_id),
        position: Number(row.position),
        group: row.superset_group,
      });
    }

    for (const id of ids) {
      const entry = found.get(id)!;
      if (entry.workoutId !== workoutId) {
        throw new WorkoutInputError('Every entry of a superset must be in the same workout.');
      }
      if (entry.group !== null) {
        throw new WorkoutInputError('An exercise is already in a superset. Clear that superset first.');
      }
    }

    const positions = ids.map((id) => found.get(id)!.position);
    const first = Math.min(...positions);
    if (Math.max(...positions) - first + 1 !== ids.length) {
      throw new WorkoutInputError('The exercises of a superset must be next to each other in the workout.');
    }

    const next = await tx.execute(
      'SELECT COALESCE(MAX(superset_group), 0) + 1 AS next FROM workout_exercises WHERE workout_id = ?',
      [workoutId],
    );
    group = Number(next.rows[0]?.next ?? 1);

    // Positions are unique per workout, so the run is moved in two passes: first each entry to a
    // temporary position above every position in the workout, then to its final place in the run.
    const top = await tx.execute(
      'SELECT COALESCE(MAX(position), -1) + 1 AS top FROM workout_exercises WHERE workout_id = ?',
      [workoutId],
    );
    const temporary = Number(top.rows[0]?.top ?? 0);
    for (let index = 0; index < ids.length; index++) {
      await tx.execute('UPDATE workout_exercises SET position = ? WHERE id = ?', [temporary + index, ids[index]]);
    }
    for (let index = 0; index < ids.length; index++) {
      await tx.execute('UPDATE workout_exercises SET position = ?, superset_group = ? WHERE id = ?', [
        first + index,
        group,
        ids[index],
      ]);
    }
  });
  return group;
}

/**
 * Removes a superset group from all its entries. The entries keep their positions, and nothing else
 * changes. A group id that does not exist (or no longer has entries) changes nothing.
 */
export async function clearSuperset(sql: Sql, workoutId: string, groupId: number): Promise<void> {
  if (!Number.isInteger(groupId) || groupId < 1) {
    throw new WorkoutInputError('A superset group id is a whole number from 1 up.');
  }
  await sql.transaction(async (tx) => {
    await requireWorkoutRow(tx, workoutId);
    await tx.execute(
      'UPDATE workout_exercises SET superset_group = NULL WHERE workout_id = ? AND superset_group = ?',
      [workoutId, groupId],
    );
  });
}

/** The superset groups of a workout, in position order (a group sits where its first entry is). */
export async function listSupersetGroups(sql: Reader, workoutId: string): Promise<SupersetGroup[]> {
  const result = await sql.execute(
    `SELECT id, superset_group FROM workout_exercises
      WHERE workout_id = ? AND superset_group IS NOT NULL
      ORDER BY position`,
    [workoutId],
  );
  const groups = new Map<number, string[]>();
  for (const row of result.rows) {
    const group = Number(row.superset_group);
    const list = groups.get(group) ?? [];
    list.push(String(row.id));
    groups.set(group, list);
  }
  return [...groups].map(([group, workoutExerciseIds]) => ({ group, workoutExerciseIds }));
}
