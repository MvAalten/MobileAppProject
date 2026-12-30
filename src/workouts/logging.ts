/**
 * Workout logging: a workout is a session on a date. It has ordered exercises, and each exercise
 * has ordered sets. Every set is written by its own call (`logSet`), so a crash loses nothing.
 * Schema: migration 0004 (`workouts`, `workout_exercises`, `workout_sets`); superset groups are
 * migration 0005 (`workout_exercises.superset_group`, written by `src/workouts/supersets.ts`).
 *
 * Units: every weight is stored in kg (`weight_kg`). The value and unit the user entered are kept
 * (`entered_weight`, `entered_unit`). lbs convert with 1 lb = 0.45359237 kg, rounded to 0.01 kg, but
 * a positive weight never stores as less than 0.01 kg.
 *
 * Exercises referenced by a workout may be archived; `getWorkout` still lists them, with
 * `archived: true`. An exercise must exist when it is added. The same exercise may appear more than
 * once in a workout.
 *
 * In this file, the only hard delete is `deleteSet`, which deletes one set. Workouts and exercises are never
 * deleted. The app connection does not enable SQLite foreign keys, so nothing here relies on cascades.
 */
import { deviceCrypto } from '@/platform';
import type { Database } from '@/db';
import { ExerciseNotFoundError, type RandomBytes } from '@/exercises/write';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Sql, 'execute'>;

export const SET_TYPES = ['normal', 'warmup', 'dropset', 'failure', 'bodyweight', 'timed', 'amrap'] as const;
export type SetType = (typeof SET_TYPES)[number];
export const WEIGHT_UNITS = ['kg', 'lbs'] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

export const LB_IN_KG = 0.45359237;
export const WEIGHT_MAX = 1000;
export const REPS_MAX = 1000;
export const DURATION_MAX_SECONDS = 86400;
export const NOTE_MAX_LENGTH = 500;

export const WORKOUT_ID_PREFIX = 'wrk-';
export const WORKOUT_EXERCISE_ID_PREFIX = 'wrx-';
export const SET_ID_PREFIX = 'wrs-';

/** Thrown for input that breaks the rules; the message names the field, never the value. */
export class WorkoutInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkoutInputError';
  }
}

export class WorkoutNotFoundError extends Error {
  constructor(id: string) {
    super(`No workout with id ${id}.`);
    this.name = 'WorkoutNotFoundError';
  }
}

export class WorkoutExerciseNotFoundError extends Error {
  constructor(id: string) {
    super(`No exercise in a workout with id ${id}.`);
    this.name = 'WorkoutExerciseNotFoundError';
  }
}

export class SetNotFoundError extends Error {
  constructor(id: string) {
    super(`No set with id ${id}.`);
    this.name = 'SetNotFoundError';
  }
}

export type LogOptions = {
  /** Random source for new ids; tests replace it, the app uses the platform CSPRNG. */
  randomBytes?: RandomBytes;
  /** ISO timestamp for the row's times; defaults to now. */
  now?: string;
};

/** What the user entered for one set. Which fields are needed depends on `setType`; see `SET_RULES`. */
export type SetInput = {
  setType: SetType;
  reps?: number | null;
  /** The weight as the user entered it, in `unit`. */
  weight?: number | null;
  unit?: WeightUnit | null;
  durationSeconds?: number | null;
};

/** The checked values of one set, ready to store. Weight in kg is derived from the entered value. */
export type SetValues = {
  setType: SetType;
  reps: number | null;
  weightKg: number | null;
  enteredWeight: number | null;
  enteredUnit: WeightUnit | null;
  durationSeconds: number | null;
};

export type LoggedSet = SetValues & {
  id: string;
  position: number;
  completedAt: string;
  createdAt: string;
};

export type LoggedExercise = {
  /** The id of this entry in the workout; the same exercise can appear twice. */
  id: string;
  position: number;
  exerciseId: string;
  /** The exercise's current name. */
  name: string;
  archived: boolean;
  /** The superset group this entry is in (see `src/workouts/supersets.ts`), or null when it is in none. */
  supersetGroup: number | null;
  sets: LoggedSet[];
};

export type Workout = {
  id: string;
  startedAt: string;
  /** Null while the workout is still open; such a workout is listed and readable. */
  finishedAt: string | null;
  note: string | null;
  createdAt: string;
  exercises: LoggedExercise[];
};

export type WorkoutSummary = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  note: string | null;
  createdAt: string;
  exerciseCount: number;
};

type Presence = 'required' | 'optional' | 'forbidden';
type SetRule = { reps: Presence; weight: Presence; duration: Presence };

const WEIGHT_AND_REPS: SetRule = { reps: 'required', weight: 'required', duration: 'forbidden' };

/** Which values each set type takes. The same table drives validation and the tests. */
export const SET_RULES: Record<SetType, SetRule> = {
  normal: WEIGHT_AND_REPS,
  warmup: WEIGHT_AND_REPS,
  dropset: WEIGHT_AND_REPS,
  failure: WEIGHT_AND_REPS,
  amrap: WEIGHT_AND_REPS,
  bodyweight: { reps: 'required', weight: 'optional', duration: 'forbidden' },
  timed: { reps: 'forbidden', weight: 'optional', duration: 'required' },
};

function present(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** Checks whether a field may or must be present for this set type. Returns whether it is present. */
function checkPresence(field: string, value: unknown, presence: Presence): boolean {
  const has = present(value);
  if (presence === 'required' && !has) throw new WorkoutInputError(`${field} is required for this set type.`);
  if (presence === 'forbidden' && has) throw new WorkoutInputError(`${field} is not used by this set type.`);
  return has;
}

function isWholeNumberIn(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

function checkReps(value: unknown): number {
  if (!isWholeNumberIn(value, REPS_MAX)) {
    throw new WorkoutInputError(`Reps must be a whole number from 0 to ${REPS_MAX}.`);
  }
  return value;
}

function checkDuration(value: unknown): number {
  if (!isWholeNumberIn(value, DURATION_MAX_SECONDS)) {
    throw new WorkoutInputError(`Duration must be a whole number of seconds from 0 to ${DURATION_MAX_SECONDS}.`);
  }
  return value;
}

/**
 * A number from 0 to 1000 in the entered unit, with at most 2 decimals. Returns the value rounded to
 * 2 decimals, so float noise such as 0.1 + 0.2 is stored as 0.3. A value with a third decimal is refused.
 */
function checkWeight(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > WEIGHT_MAX ||
    Math.abs(value * 100 - Math.round(value * 100)) > 1e-9
  ) {
    throw new WorkoutInputError(`Weight must be a number from 0 to ${WEIGHT_MAX} with at most 2 decimals.`);
  }
  return Math.round(value * 100) / 100;
}

/**
 * Weight in kg for storage. kg is kept as entered. lbs are converted and rounded to 0.01 kg, but a
 * positive weight never rounds down to 0 (it becomes 0.01).
 */
export function toKilograms(entered: number, unit: WeightUnit): number {
  if (unit === 'kg') return entered;
  const kg = Math.round(entered * LB_IN_KG * 100) / 100;
  return entered > 0 && kg < 0.01 ? 0.01 : kg;
}

/**
 * Checks one set against its type: required, optional and forbidden fields, and the bounds. Throws
 * `WorkoutInputError` on the first problem. Returns the values to store.
 */
export function validateSet(input: unknown): SetValues {
  if (typeof input !== 'object' || input === null) throw new WorkoutInputError('A set must be an object.');
  const set = input as Partial<SetInput>;
  if (typeof set.setType !== 'string' || !(SET_TYPES as readonly string[]).includes(set.setType)) {
    throw new WorkoutInputError('Set type must be one of the seven set types.');
  }
  const setType = set.setType as SetType;
  const rule = SET_RULES[setType];

  const reps = checkPresence('Reps', set.reps, rule.reps) ? checkReps(set.reps) : null;

  const hasWeight = checkPresence('Weight', set.weight, rule.weight);
  let weight: number | null = null;
  let unit: WeightUnit | null = null;
  if (hasWeight) {
    weight = checkWeight(set.weight);
    if (!(WEIGHT_UNITS as readonly unknown[]).includes(set.unit)) {
      throw new WorkoutInputError('A weight needs a unit: kg or lbs.');
    }
    unit = set.unit as WeightUnit;
  } else if (present(set.unit)) {
    throw new WorkoutInputError('A unit is only given together with a weight.');
  }

  const durationSeconds = checkPresence('Duration', set.durationSeconds, rule.duration)
    ? checkDuration(set.durationSeconds)
    : null;

  return {
    setType,
    reps,
    weightKg: weight === null || unit === null ? null : toKilograms(weight, unit),
    enteredWeight: weight,
    enteredUnit: unit,
    durationSeconds,
  };
}

/** Trims a note and checks it: at most 500 characters (code points). Empty means no note. */
export function validateNote(note: unknown): string | null {
  if (note === undefined || note === null) return null;
  if (typeof note !== 'string') throw new WorkoutInputError('Note must be text.');
  const trimmed = note.trim();
  if (trimmed === '') return null;
  // SQLite's length() stops at a NUL, so a note with one would fail the table's CHECK with a raw error.
  if (trimmed.includes('\u0000')) throw new WorkoutInputError('Note must not contain control characters.');
  if ([...trimmed].length > NOTE_MAX_LENGTH) {
    throw new WorkoutInputError(`Note must be at most ${NOTE_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new id: the prefix + 32 lower-case hex characters from 16 random bytes. */
async function newId(prefix: string, randomBytes: RandomBytes = deviceCrypto.randomBytes): Promise<string> {
  const bytes = await randomBytes(16);
  if (bytes.length !== 16) throw new Error('Random source did not return 16 bytes.');
  return `${prefix}${hex(bytes)}`;
}

function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

async function requireWorkout(sql: Reader, id: string): Promise<{ finished_at: unknown }> {
  const result = await sql.execute('SELECT finished_at FROM workouts WHERE id = ?', [id]);
  const row = result.rows[0];
  if (!row) throw new WorkoutNotFoundError(id);
  return { finished_at: row.finished_at };
}

async function requireWorkoutExercise(sql: Reader, id: string): Promise<void> {
  const result = await sql.execute('SELECT id FROM workout_exercises WHERE id = ?', [id]);
  if (result.rows.length === 0) throw new WorkoutExerciseNotFoundError(id);
}

async function requireSet(sql: Reader, id: string): Promise<void> {
  const result = await sql.execute('SELECT id FROM workout_sets WHERE id = ?', [id]);
  if (result.rows.length === 0) throw new SetNotFoundError(id);
}

/** Opens a workout on `now` and returns its id. `note` is optional. */
export async function startWorkout(
  sql: Sql,
  options: LogOptions & { note?: string | null } = {},
): Promise<string> {
  const note = validateNote(options.note);
  const id = await newId(WORKOUT_ID_PREFIX, options.randomBytes);
  const now = options.now ?? new Date().toISOString();
  await sql.execute(
    'INSERT INTO workouts (id, started_at, finished_at, note, created_at) VALUES (?, ?, NULL, ?, ?)',
    [id, now, note, now],
  );
  return id;
}

/** Sets `finished_at` on a workout that is still open. Finishing a finished workout changes nothing. */
export async function finishWorkout(sql: Sql, id: string, options: LogOptions = {}): Promise<void> {
  const now = options.now ?? new Date().toISOString();
  await sql.transaction(async (tx) => {
    const workout = await requireWorkout(tx, id);
    if (workout.finished_at !== null) return;
    await tx.execute('UPDATE workouts SET finished_at = ? WHERE id = ?', [now, id]);
  });
}

/**
 * Adds an exercise at the end of a workout and returns the id of the new entry. The exercise must
 * exist; archived is fine. The same exercise may be added again.
 */
export async function addExerciseToWorkout(
  sql: Sql,
  workoutId: string,
  exerciseId: string,
  options: LogOptions = {},
): Promise<string> {
  if (typeof exerciseId !== 'string' || exerciseId === '') {
    throw new WorkoutInputError('Exercise must be given as an exerciseId.');
  }
  const id = await newId(WORKOUT_EXERCISE_ID_PREFIX, options.randomBytes);
  const now = options.now ?? new Date().toISOString();
  await sql.transaction(async (tx) => {
    await requireWorkout(tx, workoutId);
    const exercise = await tx.execute('SELECT id FROM exercises WHERE id = ?', [exerciseId]);
    if (exercise.rows.length === 0) throw new ExerciseNotFoundError(exerciseId);
    const next = await tx.execute(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM workout_exercises WHERE workout_id = ?',
      [workoutId],
    );
    await tx.execute(
      `INSERT INTO workout_exercises (id, workout_id, position, exercise_id, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [id, workoutId, Number(next.rows[0]?.next ?? 0), exerciseId, now],
    );
  });
  return id;
}

/**
 * Logs one set at the end of an exercise in a workout, in its own transaction, and returns the set id.
 * The set is complete as soon as it is logged (`completed_at` = now). Other sets are not touched.
 */
export async function logSet(
  sql: Sql,
  workoutExerciseId: string,
  input: SetInput,
  options: LogOptions = {},
): Promise<string> {
  const values = validateSet(input);
  const id = await newSetId(options.randomBytes);
  const now = options.now ?? new Date().toISOString();
  await sql.transaction(async (tx) => {
    await appendValidatedSet(tx, workoutExerciseId, values, id, now);
  });
  return id;
}

/** A new set id (`wrs-` + 32 hex). Used by `logSet` and by the history copy. */
export function newSetId(randomBytes?: RandomBytes): Promise<string> {
  return newId(SET_ID_PREFIX, randomBytes);
}

/** A new workout id (`wrk-` + 32 hex). Used by `startWorkout` and by the workout copy. */
export function newWorkoutId(randomBytes?: RandomBytes): Promise<string> {
  return newId(WORKOUT_ID_PREFIX, randomBytes);
}

/** A new workout entry id (`wrx-` + 32 hex). Used by `addExerciseToWorkout` and by the workout copy. */
export function newWorkoutExerciseId(randomBytes?: RandomBytes): Promise<string> {
  return newId(WORKOUT_EXERCISE_ID_PREFIX, randomBytes);
}

/**
 * Appends already-validated values as the last set of a workout exercise. It opens no transaction of
 * its own, so the caller runs it inside one (`logSet` does, and so does the history copy, so several
 * sets can be added all-or-nothing). Callers must validate with `validateSet` first.
 */
export async function appendValidatedSet(
  tx: Reader,
  workoutExerciseId: string,
  values: SetValues,
  id: string,
  now: string,
): Promise<void> {
  await requireWorkoutExercise(tx, workoutExerciseId);
  const next = await tx.execute(
    'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM workout_sets WHERE workout_exercise_id = ?',
    [workoutExerciseId],
  );
  await tx.execute(
    `INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight,
                               entered_unit, duration_seconds, completed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      workoutExerciseId,
      Number(next.rows[0]?.next ?? 0),
      values.setType,
      values.reps,
      values.weightKg,
      values.enteredWeight,
      values.enteredUnit,
      values.durationSeconds,
      now,
      now,
    ],
  );
}

/**
 * Replaces the values of one set (its type too) and keeps its position and times. The same checks as
 * `logSet`. If anything is wrong, the set does not change.
 */
export async function updateSet(sql: Sql, setId: string, input: SetInput): Promise<void> {
  const values = validateSet(input);
  await sql.transaction(async (tx) => {
    await requireSet(tx, setId);
    await tx.execute(
      `UPDATE workout_sets
          SET set_type = ?, reps = ?, weight_kg = ?, entered_weight = ?, entered_unit = ?, duration_seconds = ?
        WHERE id = ?`,
      [
        values.setType,
        values.reps,
        values.weightKg,
        values.enteredWeight,
        values.enteredUnit,
        values.durationSeconds,
        setId,
      ],
    );
  });
}

/**
 * Deletes one set. This is the only hard delete in this file (template deletion lives in templates.ts). It never deletes a workout or an
 * exercise entry, and it does not renumber the other sets (their positions keep their order).
 */
export async function deleteSet(sql: Sql, setId: string): Promise<void> {
  await sql.transaction(async (tx) => {
    await requireSet(tx, setId);
    await tx.execute('DELETE FROM workout_sets WHERE id = ?', [setId]);
  });
}

function mapSet(row: Record<string, unknown>): LoggedSet {
  return {
    id: String(row.id),
    position: Number(row.position),
    setType: String(row.set_type) as SetType,
    reps: numberOrNull(row.reps),
    weightKg: numberOrNull(row.weight_kg),
    enteredWeight: numberOrNull(row.entered_weight),
    enteredUnit: (row.entered_unit ?? null) as WeightUnit | null,
    durationSeconds: numberOrNull(row.duration_seconds),
    completedAt: String(row.completed_at),
    createdAt: String(row.created_at),
  };
}

/** One workout with its exercises in order, and each exercise's sets in order. Null if there is no such id. */
export async function getWorkout(sql: Reader, id: string): Promise<Workout | null> {
  const header = await sql.execute(
    'SELECT id, started_at, finished_at, note, created_at FROM workouts WHERE id = ?',
    [id],
  );
  const row = header.rows[0];
  if (!row) return null;

  const entries = await sql.execute(
    `SELECT we.id, we.position, we.exercise_id, we.superset_group, x.name, x.archived
       FROM workout_exercises we
       LEFT JOIN exercises x ON x.id = we.exercise_id
      WHERE we.workout_id = ?
      ORDER BY we.position`,
    [id],
  );
  const sets = await sql.execute(
    `SELECT s.*
       FROM workout_sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
      WHERE we.workout_id = ?
      ORDER BY we.position, s.position`,
    [id],
  );
  const setsByEntry = new Map<string, LoggedSet[]>();
  for (const setRow of sets.rows) {
    const key = String(setRow.workout_exercise_id);
    const list = setsByEntry.get(key) ?? [];
    list.push(mapSet(setRow));
    setsByEntry.set(key, list);
  }

  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at === null ? null : String(row.finished_at),
    note: row.note === null ? null : String(row.note),
    createdAt: String(row.created_at),
    exercises: entries.rows.map((entry) => {
      if (typeof entry.name !== 'string') {
        throw new Error('A workout refers to an exercise that does not exist.');
      }
      const entryId = String(entry.id);
      return {
        id: entryId,
        position: Number(entry.position),
        exerciseId: String(entry.exercise_id),
        name: entry.name,
        archived: entry.archived === 1,
        supersetGroup: entry.superset_group === null ? null : Number(entry.superset_group),
        sets: setsByEntry.get(entryId) ?? [],
      };
    }),
  };
}

/** All workouts, newest first (open and finished). No sets; `exerciseCount` is the number of entries. */
export async function listWorkouts(sql: Reader): Promise<WorkoutSummary[]> {
  const result = await sql.execute(
    `SELECT w.id, w.started_at, w.finished_at, w.note, w.created_at,
            (SELECT count(*) FROM workout_exercises we WHERE we.workout_id = w.id) AS exercise_count
       FROM workouts w
      ORDER BY w.started_at DESC, w.id DESC`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at === null ? null : String(row.finished_at),
    note: row.note === null ? null : String(row.note),
    createdAt: String(row.created_at),
    exerciseCount: Number(row.exercise_count),
  }));
}
