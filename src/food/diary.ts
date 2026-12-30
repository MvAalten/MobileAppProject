/**
 * Food diary: what the user ate on a day, in grams, with the calorie goal. Data and calculations only;
 * there is no screen here. Schema: migration 0007 (`food_diary_entries`); the goal is one `app_meta` row.
 *
 * Device-free: this module imports only the database type and the custom food type. The random bytes
 * for new ids come from the caller (`options.randomBytes`), so the app passes the platform CSPRNG.
 *
 * Calendar day: `day` is a local calendar date, YYYY-MM-DD, and must exist (2026-02-31 is refused).
 *
 * Foods: a diary entry points at a food by `food_id` and `food_source`. Only 'custom' foods exist now,
 * and the lookup is a switch on the source, so a later source (bundled reference data) adds a case
 * here and a migration for the source column. Archived foods cannot get a new entry or be copied, but an
 * entry of a food archived later keeps working (it can still be read, edited and deleted).
 *
 * Values: entries and totals are computed from the food's per-100 g values (value * grams / 100). A
 * nutrient the food does not give (NULL) stays NULL in the entry, and a day total is NULL when any entry
 * contributes NULL for that nutrient. Nothing is ever counted as zero. Totals also carry the count of
 * entries that do have the value. Display values are rounded to 1 decimal (`round1`); stored values and
 * the sums before rounding are not changed.
 *
 * Deleting: `deleteEntry` deletes one diary entry, the user's own choice. It never deletes or changes a
 * food. There is no function that deletes a food.
 */
import type { Database } from '@/db';
import type { RandomBytes } from './custom-foods';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Database['connection'], 'execute'>;

/** Thrown for input that breaks a rule; the message names the field. */
export class DiaryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiaryInputError';
  }
}

/** Thrown when an entry id does not exist. */
export class DiaryEntryNotFoundError extends Error {
  constructor(id: string) {
    super(`No diary entry with id ${id}.`);
    this.name = 'DiaryEntryNotFoundError';
  }
}

/** Thrown when a food is archived (or missing) and so cannot get a new diary entry. Names the food. */
export class DiaryFoodUnavailableError extends Error {
  constructor(foodName: string, reason: 'archived' | 'missing') {
    super(
      reason === 'archived'
        ? `"${foodName}" is archived, so it cannot be added to the diary. Unarchive it or remove the entry first.`
        : `The food "${foodName}" was not found, so it cannot be added to the diary.`,
    );
    this.name = 'DiaryFoodUnavailableError';
  }
}

export type DiaryOptions = {
  randomBytes: RandomBytes;
  /** ISO timestamp for `created_at`; defaults to now. */
  now?: string;
};

export const DIARY_ID_PREFIX = 'fd-';
export const GRAMS_MIN = 1;
export const GRAMS_MAX = 5000;
export const PORTION_LABEL_MAX_LENGTH = 40;
/** The app_meta key that holds the calorie goal. */
export const KCAL_GOAL_META_KEY = 'kcal_goal';
export const KCAL_GOAL_MIN = 500;
export const KCAL_GOAL_MAX = 10000;

/** Where a food comes from. Only 'custom' exists yet; see the module comment. */
export const FOOD_SOURCES = ['custom'] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];

export type DiaryNutrient = 'kcal' | 'proteinG' | 'carbsG' | 'fatG' | 'fibreG';
export const DIARY_NUTRIENTS: readonly DiaryNutrient[] = ['kcal', 'proteinG', 'carbsG', 'fatG', 'fibreG'];

export type DiaryEntry = {
  id: string;
  day: string;
  foodId: string;
  foodSource: FoodSource;
  /** The food's current name; null only if the food row is missing. */
  foodName: string | null;
  grams: number;
  portionLabel: string | null;
  createdAt: string;
  /** Computed values for this entry, display-rounded; null where the food does not give the value. */
  kcal: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  fibreG: number | null;
};

export type DayTotal = {
  /** Sum over the entries, or null when any entry contributes null for this nutrient. */
  total: number | null;
  /** How many entries have a value for this nutrient (the rest are unknown, not zero). */
  entriesWithValue: number;
};

export type DayView = {
  day: string;
  entries: DiaryEntry[];
  totals: Record<DiaryNutrient, DayTotal>;
};

export type DayStatus = {
  totalKcal: number | null;
  goalKcal: number | null;
  /** goal minus total, display-rounded; null if either is unknown. */
  differenceKcal: number | null;
};

export type LogFoodInput = {
  day: string;
  foodId: string;
  grams: number;
  portionLabel?: string | null;
  foodSource?: FoodSource;
};

export type EntryPatch = {
  grams?: number;
  /** null clears the portion label. */
  portionLabel?: string | null;
};

// ---- rules -------------------------------------------------------------------------------------

/** Rounds for display only: one decimal place. */
export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** True for YYYY-MM-DD that names a real calendar date (2026-02-31 is refused). */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0 to 99 onto 1900 to 1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function checkDay(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new DiaryInputError('Day must be a date in the form YYYY-MM-DD.');
  }
  if (!isCalendarDay(value)) {
    throw new DiaryInputError('Day must be a real calendar date; that day does not exist.');
  }
  return value;
}

export function checkGrams(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DiaryInputError('Grams must be a finite number.');
  }
  if (value < GRAMS_MIN || value > GRAMS_MAX) {
    throw new DiaryInputError(`Grams must be from ${GRAMS_MIN} to ${GRAMS_MAX}.`);
  }
  // At most one decimal: value * 10 must be a whole number, allowing only for float error.
  const tenths = value * 10;
  if (Math.abs(tenths - Math.round(tenths)) > 1e-9) {
    throw new DiaryInputError('Grams may have at most 1 decimal.');
  }
  return value;
}

/** A portion label, trimmed; empty means none (NULL). Refused if not text, too long or with NUL. */
export function checkPortionLabel(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new DiaryInputError('Portion label must be text.');
  if (value.includes('\u0000')) throw new DiaryInputError('Portion label must not contain NUL characters.');
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if ([...trimmed].length > PORTION_LABEL_MAX_LENGTH) {
    throw new DiaryInputError(`Portion label must be at most ${PORTION_LABEL_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

function checkFoodSource(value: unknown): FoodSource {
  if (value === undefined) return 'custom';
  if ((FOOD_SOURCES as readonly unknown[]).includes(value)) return value as FoodSource;
  throw new DiaryInputError('Food source is not known.');
}

export function checkFoodId(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new DiaryInputError('Food id must be text.');
  return value;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new diary entry id: `fd-` plus 32 lower-case hex characters from 16 random bytes. */
export async function newDiaryEntryId(randomBytes: RandomBytes): Promise<string> {
  const bytes = await randomBytes(16);
  if (bytes.length !== 16) throw new Error('Random source did not return 16 bytes.');
  return `${DIARY_ID_PREFIX}${hex(bytes)}`;
}

function nowOr(options: { now?: string }): string {
  return options.now ?? new Date().toISOString();
}

// ---- foods ---------------------------------------------------------------------------------------

export type FoodState = {
  name: string;
  archived: boolean;
  /** Per 100 g; null when the food does not give it. */
  values: Record<DiaryNutrient, number | null>;
};

/** Reads one food from its source table. A switch so that a later source adds one case. */
export async function readFood(sql: Reader, source: FoodSource, foodId: string): Promise<FoodState | null> {
  switch (source) {
    case 'custom': {
      const result = await sql.execute(
        'SELECT name, archived, kcal, protein_g, carbs_g, fat_g, fibre_g FROM custom_foods WHERE id = ?',
        [foodId],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        name: String(row.name),
        archived: row.archived === 1,
        values: {
          kcal: numberOrNull(row.kcal),
          proteinG: numberOrNull(row.protein_g),
          carbsG: numberOrNull(row.carbs_g),
          fatG: numberOrNull(row.fat_g),
          fibreG: numberOrNull(row.fibre_g),
        },
      };
    }
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

// ---- entries -------------------------------------------------------------------------------------

/**
 * Logs one food on a day. The food must exist and be active (not archived). Returns the new entry id.
 * Nothing is written when a check fails.
 */
export async function logFood(sql: Sql, input: LogFoodInput, options: DiaryOptions): Promise<string> {
  const day = checkDay(input.day);
  const grams = checkGrams(input.grams);
  const portionLabel = checkPortionLabel(input.portionLabel);
  const foodId = checkFoodId(input.foodId);
  const source = checkFoodSource(input.foodSource);

  const id = await newDiaryEntryId(options.randomBytes);
  const now = nowOr(options);
  await sql.transaction(async (tx) => {
    const food = await readFood(tx, source, foodId);
    if (!food) throw new DiaryFoodUnavailableError(foodId, 'missing');
    if (food.archived) throw new DiaryFoodUnavailableError(food.name, 'archived');
    await insertEntry(tx, { id, day, foodId, source, grams, portionLabel, createdAt: now });
  });
  return id;
}

/** One new diary row, already checked. Shared by `logFood` and the meal presets (`src/food/presets.ts`). */
export type NewEntryRow = {
  id: string;
  day: string;
  foodId: string;
  source: FoodSource;
  grams: number;
  portionLabel: string | null;
  createdAt: string;
};

/** Writes one diary row. The caller checks the day, grams, label and food first, inside its transaction. */
export async function insertEntry(sql: Pick<Database['connection'], 'execute'>, row: NewEntryRow): Promise<void> {
  await sql.execute(
    `INSERT INTO food_diary_entries (id, day, food_id, food_source, grams, portion_label, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.day, row.foodId, row.source, row.grams, row.portionLabel, row.createdAt],
  );
}

/**
 * Changes the grams and/or the portion label of one entry. An omitted field is left as it is, and
 * `portionLabel: null` clears it. The food is not checked (an entry of an archived food can still be
 * corrected). Unknown id: `DiaryEntryNotFoundError`. Nothing is written when a check fails.
 */
export async function updateEntry(sql: Sql, id: string, patch: EntryPatch): Promise<void> {
  const grams = patch.grams === undefined ? undefined : checkGrams(patch.grams);
  const portionLabel = patch.portionLabel === undefined ? undefined : checkPortionLabel(patch.portionLabel);
  await sql.transaction(async (tx) => {
    const exists = await tx.execute('SELECT id FROM food_diary_entries WHERE id = ?', [id]);
    if (exists.rows.length === 0) throw new DiaryEntryNotFoundError(id);
    if (grams !== undefined) {
      await tx.execute('UPDATE food_diary_entries SET grams = ? WHERE id = ?', [grams, id]);
    }
    if (portionLabel !== undefined) {
      await tx.execute('UPDATE food_diary_entries SET portion_label = ? WHERE id = ?', [portionLabel, id]);
    }
  });
}

/**
 * Deletes one diary entry. The user's own choice, and the only hard delete in this module. It never
 * deletes or changes the food. Unknown id: `DiaryEntryNotFoundError`.
 */
export async function deleteEntry(sql: Sql, id: string): Promise<void> {
  await sql.transaction(async (tx) => {
    const exists = await tx.execute('SELECT id FROM food_diary_entries WHERE id = ?', [id]);
    if (exists.rows.length === 0) throw new DiaryEntryNotFoundError(id);
    await tx.execute('DELETE FROM food_diary_entries WHERE id = ?', [id]);
  });
}

/**
 * The entries of one day in creation order, each with the food's current name and its values for the
 * grams logged, plus the day's totals. Read only.
 */
export async function listDay(sql: Reader, day: string): Promise<DayView> {
  const checked = checkDay(day);
  const result = await sql.execute(
    `SELECT e.id, e.day, e.food_id, e.food_source, e.grams, e.portion_label, e.created_at,
            f.name, f.kcal, f.protein_g, f.carbs_g, f.fat_g, f.fibre_g
       FROM food_diary_entries e
       LEFT JOIN custom_foods f ON e.food_source = 'custom' AND f.id = e.food_id
      WHERE e.day = ?
      ORDER BY e.created_at, e.rowid`,
    [checked],
  );

  const sums: Record<DiaryNutrient, { sum: number; unknown: number; known: number }> = {
    kcal: { sum: 0, unknown: 0, known: 0 },
    proteinG: { sum: 0, unknown: 0, known: 0 },
    carbsG: { sum: 0, unknown: 0, known: 0 },
    fatG: { sum: 0, unknown: 0, known: 0 },
    fibreG: { sum: 0, unknown: 0, known: 0 },
  };

  const entries: DiaryEntry[] = result.rows.map((row) => {
    const grams = Number(row.grams);
    const per100: Record<DiaryNutrient, number | null> = {
      kcal: numberOrNull(row.kcal),
      proteinG: numberOrNull(row.protein_g),
      carbsG: numberOrNull(row.carbs_g),
      fatG: numberOrNull(row.fat_g),
      fibreG: numberOrNull(row.fibre_g),
    };
    const values = {} as Record<DiaryNutrient, number | null>;
    for (const nutrient of DIARY_NUTRIENTS) {
      const value = per100[nutrient];
      const exact = value === null ? null : (value * grams) / 100;
      values[nutrient] = exact;
      const bucket = sums[nutrient];
      if (exact === null) {
        bucket.unknown += 1;
      } else {
        bucket.sum += exact;
        bucket.known += 1;
      }
    }
    return {
      id: String(row.id),
      day: String(row.day),
      foodId: String(row.food_id),
      foodSource: String(row.food_source) as FoodSource,
      foodName: typeof row.name === 'string' ? row.name : null,
      grams,
      portionLabel: typeof row.portion_label === 'string' ? row.portion_label : null,
      createdAt: String(row.created_at),
      kcal: roundOrNull(values.kcal),
      proteinG: roundOrNull(values.proteinG),
      carbsG: roundOrNull(values.carbsG),
      fatG: roundOrNull(values.fatG),
      fibreG: roundOrNull(values.fibreG),
    };
  });

  const totals = {} as Record<DiaryNutrient, DayTotal>;
  for (const nutrient of DIARY_NUTRIENTS) {
    const bucket = sums[nutrient];
    totals[nutrient] = {
      total: bucket.unknown > 0 ? null : round1(bucket.sum),
      entriesWithValue: bucket.known,
    };
  }
  return { day: checked, entries, totals };
}

function roundOrNull(value: number | null): number | null {
  return value === null ? null : round1(value);
}

/**
 * Copies every entry of `fromDay` into `toDay` as new entries (same food, grams and portion label,
 * created now), in one transaction. Returns the count. A day with no entries copies nothing (0). If any
 * food of the day is archived (or missing), the whole copy is refused, names the food, and writes nothing.
 * Entries already on `toDay` are kept; the copies are added after them.
 */
export async function copyDay(
  sql: Sql,
  fromDay: string,
  toDay: string,
  options: DiaryOptions,
): Promise<number> {
  const from = checkDay(fromDay);
  const to = checkDay(toDay);
  if (from === to) throw new DiaryInputError('The day to copy to must be different from the day copied.');

  const now = nowOr(options);
  let copied = 0;
  await sql.transaction(async (tx) => {
    const source = await tx.execute(
      `SELECT food_id, food_source, grams, portion_label
         FROM food_diary_entries WHERE day = ? ORDER BY created_at, rowid`,
      [from],
    );
    // Check every food before the first write, so a refusal leaves the diary as it was.
    for (const row of source.rows) {
      const foodSource = String(row.food_source) as FoodSource;
      const foodId = String(row.food_id);
      const food = await readFood(tx, foodSource, foodId);
      if (!food) throw new DiaryFoodUnavailableError(foodId, 'missing');
      if (food.archived) throw new DiaryFoodUnavailableError(food.name, 'archived');
    }
    for (const row of source.rows) {
      const id = await newDiaryEntryId(options.randomBytes);
      await tx.execute(
        `INSERT INTO food_diary_entries (id, day, food_id, food_source, grams, portion_label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          to,
          String(row.food_id),
          String(row.food_source),
          Number(row.grams),
          typeof row.portion_label === 'string' ? row.portion_label : null,
          now,
        ],
      );
      copied += 1;
    }
  });
  return copied;
}

// ---- calorie goal ----------------------------------------------------------------------------------

/**
 * Sets the calorie goal (a whole number from 500 to 10000), or clears it with null. Anything else is
 * refused with `DiaryInputError` and nothing is written. Stored in `app_meta` under `kcal_goal`.
 */
export async function setKcalGoal(sql: Sql, kcal: number | null): Promise<void> {
  if (kcal === null) {
    await sql.execute('DELETE FROM app_meta WHERE key = ?', [KCAL_GOAL_META_KEY]);
    return;
  }
  if (typeof kcal !== 'number' || !Number.isInteger(kcal) || kcal < KCAL_GOAL_MIN || kcal > KCAL_GOAL_MAX) {
    throw new DiaryInputError(
      `The calorie goal must be a whole number from ${KCAL_GOAL_MIN} to ${KCAL_GOAL_MAX} kcal, or empty to clear it.`,
    );
  }
  await sql.execute(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [KCAL_GOAL_META_KEY, String(kcal)],
  );
}

/** The calorie goal, or null when none is set (or the stored value is not a valid goal). */
export async function getKcalGoal(sql: Reader): Promise<number | null> {
  const result = await sql.execute('SELECT value FROM app_meta WHERE key = ?', [KCAL_GOAL_META_KEY]);
  const value = result.rows[0]?.value;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const kcal = Number(value);
  return Number.isInteger(kcal) && kcal >= KCAL_GOAL_MIN && kcal <= KCAL_GOAL_MAX ? kcal : null;
}

/**
 * The day's kcal total against the goal. A null total (an entry without kcal) or a missing goal gives
 * a null difference; nothing is assumed.
 */
export async function dayStatus(sql: Reader, day: string): Promise<DayStatus> {
  const view = await listDay(sql, day);
  const goalKcal = await getKcalGoal(sql);
  const totalKcal = view.totals.kcal.total;
  // The difference is taken from the exact sum, not the rounded total, so rounding happens only at output.
  let exactKcal: number | null = null;
  if (totalKcal !== null) {
    const result = await sql.execute(
      `SELECT COALESCE(SUM(f.kcal * e.grams / 100.0), 0) AS kcal
         FROM food_diary_entries e
         LEFT JOIN custom_foods f ON f.id = e.food_id AND e.food_source = 'custom'
        WHERE e.day = ?`,
      [day],
    );
    exactKcal = Number(result.rows[0]?.kcal ?? 0);
  }
  return {
    totalKcal,
    goalKcal,
    differenceKcal: exactKcal === null || goalKcal === null ? null : round1(goalKcal - exactKcal),
  };
}
