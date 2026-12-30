/**
 * Write and read API for custom foods: items the user adds that are not in the bundled NEVO or
 * Open Food Facts data. Values are per 100 g. Custom foods are stored in `custom_foods` only; this
 * module never reads or changes the bundled databases, and it never merges with them.
 *
 * Device-free: this module imports only the database type and the GTIN helper. The random bytes for
 * the id come from the caller (`createCustomFood` takes `randomBytes`), so the app passes the platform
 * CSPRNG and tests pass a stand-in. A food is never hard-deleted: `archiveCustomFood` hides it, and
 * there is no delete function (a test checks the exports).
 *
 * Nutrient values: `null` (or omitted on create) means "not given", never zero. On update, an omitted
 * field is left unchanged and `null` clears it to "not given".
 */
import { classifyBarcode } from '@/barcode/gtin';
import type { Database } from '@/db';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Database['connection'], 'execute'>;

/** Source of random bytes for the id suffix. The app passes the platform CSPRNG. */
export type RandomBytes = (count: number) => Promise<Uint8Array>;

/** Prefix of every custom food id. */
export const CUSTOM_FOOD_ID_PREFIX = 'cf-';

export const NAME_MAX_LENGTH = 80;
/** Upper bound for every nutrient, in grams (or kcal) per 100 g. */
export const NUTRIENT_MAX = 1000;
/** Upper bound for energy: kcal per 100 g. */
export const KCAL_MAX = 900;
/** Protein + carbs + fat + fibre may not exceed this many grams per 100 g. */
export const MACRO_SUM_MAX = 100;

/** Thrown for input that breaks the rules; the message names the field, never the value. */
export class CustomFoodInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CustomFoodInputError';
  }
}

/** Thrown when an id does not exist. */
export class CustomFoodNotFoundError extends Error {
  constructor(id: string) {
    super(`No custom food with id ${id}.`);
    this.name = 'CustomFoodNotFoundError';
  }
}

export type CustomFoodInput = {
  name: string;
  /** Any barcode form accepted by `classifyBarcode`; stored as GTIN-14. */
  barcode?: string | null;
  kcal?: number | null;
  proteinG?: number | null;
  carbsG?: number | null;
  fatG?: number | null;
  fibreG?: number | null;
};

/** Fields to change on update. An omitted field (undefined) is left as it is. */
export type CustomFoodPatch = Partial<CustomFoodInput>;

export type CustomFood = {
  id: string;
  name: string;
  /** GTIN-14, or null when the food has no barcode. */
  barcode: string | null;
  /** Values per 100 g; null means the label did not give it. */
  kcal: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  fibreG: number | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CreateOptions = {
  randomBytes: RandomBytes;
  /** ISO timestamp for `created_at` and `updated_at`; defaults to now. */
  now?: string;
};

export type ClockOptions = {
  /** ISO timestamp for `updated_at`; defaults to now. */
  now?: string;
};

type NutrientField = 'kcal' | 'proteinG' | 'carbsG' | 'fatG' | 'fibreG';
type Field = 'name' | 'barcode' | NutrientField;

const COLUMN: Record<Field, string> = {
  name: 'name',
  barcode: 'barcode',
  kcal: 'kcal',
  proteinG: 'protein_g',
  carbsG: 'carbs_g',
  fatG: 'fat_g',
  fibreG: 'fibre_g',
};

type MacroField = 'proteinG' | 'carbsG' | 'fatG' | 'fibreG';
const MACRO_FIELDS: readonly MacroField[] = ['proteinG', 'carbsG', 'fatG', 'fibreG'];

function codePointLength(text: string): number {
  return [...text].length;
}

function checkName(value: unknown): string {
  if (typeof value !== 'string') throw new CustomFoodInputError('Name must be text.');
  if (value.includes('\u0000')) throw new CustomFoodInputError('Name must not contain NUL characters.');
  const trimmed = value.trim();
  if (trimmed === '') throw new CustomFoodInputError('Name must not be empty.');
  if (codePointLength(trimmed) > NAME_MAX_LENGTH) {
    throw new CustomFoodInputError(`Name must be at most ${NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

/** True when `value * 100` is a whole number (at most 2 decimals), allowing for float error. */
function atMostTwoDecimals(value: number): boolean {
  const centi = value * 100;
  return Math.abs(centi - Math.round(centi)) < 1e-6;
}

function notGiven(value: unknown): value is null | undefined {
  return value === undefined || value === null;
}

function checkGrams(value: unknown, label: string): number | null {
  if (notGiven(value)) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CustomFoodInputError(`${label} must be a finite number.`);
  }
  if (value < 0 || value > NUTRIENT_MAX) {
    throw new CustomFoodInputError(`${label} must be from 0 to ${NUTRIENT_MAX} per 100 g.`);
  }
  if (!atMostTwoDecimals(value)) {
    throw new CustomFoodInputError(`${label} may have at most 2 decimals.`);
  }
  return value === 0 ? 0 : value;
}

function checkKcal(value: unknown): number | null {
  if (notGiven(value)) return null;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new CustomFoodInputError('Energy (kcal) must be a whole number.');
  }
  if (value < 0 || value > KCAL_MAX) {
    throw new CustomFoodInputError(`Energy (kcal) must be from 0 to ${KCAL_MAX} per 100 g.`);
  }
  return value;
}

/** A barcode as GTIN-14, or null when none is given. Restricted and invalid codes are refused. */
function checkBarcode(value: unknown): string | null {
  if (notGiven(value)) return null;
  if (typeof value !== 'string') throw new CustomFoodInputError('Barcode must be text.');
  const result = classifyBarcode(value);
  if (result.kind === 'restricted') {
    throw new CustomFoodInputError(
      'This is a restricted code (an in-store, weighed or priced item), not a product barcode. It cannot be saved.',
    );
  }
  if (result.kind === 'invalid') {
    throw new CustomFoodInputError(
      'Barcode is not a valid EAN-8, UPC-A, EAN-13 or GTIN-14 (check the length and the check digit).',
    );
  }
  return result.gtin14;
}

const MACRO_LABEL: Record<MacroField, string> = {
  proteinG: 'Protein',
  carbsG: 'Carbohydrate',
  fatG: 'Fat',
  fibreG: 'Fibre',
};

function checkNutrient(field: NutrientField, value: unknown): number | null {
  return field === 'kcal' ? checkKcal(value) : checkGrams(value, MACRO_LABEL[field as MacroField]);
}

/**
 * Refuses a food whose protein + carbs + fat + fibre is over 100 g per 100 g. Sums in hundredths of a
 * gram, so float error cannot flip the result. A null value adds nothing to the sum; it is not stored as zero.
 */
function checkMacroSum(values: Record<MacroField, number | null>): void {
  let centi = 0;
  for (const field of MACRO_FIELDS) {
    const value = values[field];
    if (value !== null) centi += Math.round(value * 100);
  }
  if (centi > MACRO_SUM_MAX * 100) {
    throw new CustomFoodInputError(
      `Protein, carbohydrate, fat and fibre together may not exceed ${MACRO_SUM_MAX} g per 100 g.`,
    );
  }
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new custom food id: `cf-` + 32 lower-case hex characters from 16 random bytes. */
export async function newCustomFoodId(randomBytes: RandomBytes): Promise<string> {
  const bytes = await randomBytes(16);
  if (bytes.length !== 16) throw new Error('Random source did not return 16 bytes.');
  return `${CUSTOM_FOOD_ID_PREFIX}${hex(bytes)}`;
}

type Row = Record<string, unknown>;

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function toCustomFood(row: Row): CustomFood {
  return {
    id: String(row.id),
    name: String(row.name),
    barcode: typeof row.barcode === 'string' ? row.barcode : null,
    kcal: nullableNumber(row.kcal),
    proteinG: nullableNumber(row.protein_g),
    carbsG: nullableNumber(row.carbs_g),
    fatG: nullableNumber(row.fat_g),
    fibreG: nullableNumber(row.fibre_g),
    archived: row.archived === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const SELECT_COLUMNS = `id, name, barcode, kcal, protein_g, carbs_g, fat_g, fibre_g, archived, created_at, updated_at`;

async function readRow(sql: Reader, id: string): Promise<CustomFood | null> {
  const result = await sql.execute(`SELECT ${SELECT_COLUMNS} FROM custom_foods WHERE id = ?`, [id]);
  const row = result.rows[0];
  return row ? toCustomFood(row) : null;
}

/** Throws if another custom food (archived or not) already has this barcode. */
async function checkBarcodeFree(sql: Reader, barcode: string, ownId: string | null): Promise<void> {
  const result = await sql.execute('SELECT id FROM custom_foods WHERE barcode = ? AND id <> ? LIMIT 1', [
    barcode,
    ownId ?? '',
  ]);
  if (result.rows.length > 0) {
    throw new CustomFoodInputError('Another custom food already uses this barcode.');
  }
}

function isBarcodeClash(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed: custom_foods\.barcode/.test(error.message);
}

function nowOr(options: ClockOptions): string {
  return options.now ?? new Date().toISOString();
}

/** Validates a whole new food. Throws `CustomFoodInputError` on the first problem. */
function checkNewFood(input: CustomFoodInput) {
  return {
    name: checkName(input.name),
    barcode: checkBarcode(input.barcode),
    kcal: checkKcal(input.kcal),
    proteinG: checkNutrient('proteinG', input.proteinG),
    carbsG: checkNutrient('carbsG', input.carbsG),
    fatG: checkNutrient('fatG', input.fatG),
    fibreG: checkNutrient('fibreG', input.fibreG),
  };
}

/** Creates a custom food (not archived) and returns it. Throws `CustomFoodInputError` before writing anything. */
export async function createCustomFood(
  sql: Sql,
  input: CustomFoodInput,
  options: CreateOptions,
): Promise<CustomFood> {
  const checked = checkNewFood(input);
  checkMacroSum(checked);
  if (checked.barcode !== null) await checkBarcodeFree(sql, checked.barcode, null);

  const id = await newCustomFoodId(options.randomBytes);
  const now = nowOr(options);
  try {
    await sql.execute(
      `INSERT INTO custom_foods
         (id, name, barcode, kcal, protein_g, carbs_g, fat_g, fibre_g, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        id,
        checked.name,
        checked.barcode,
        checked.kcal,
        checked.proteinG,
        checked.carbsG,
        checked.fatG,
        checked.fibreG,
        now,
        now,
      ],
    );
  } catch (error) {
    if (isBarcodeClash(error)) throw new CustomFoodInputError('Another custom food already uses this barcode.');
    throw error;
  }
  const food = await readRow(sql, id);
  if (!food) throw new Error(`Custom food ${id} was not found after insert.`);
  return food;
}

/**
 * Changes only the fields given in `patch`. The whole result is checked (including the macro sum over
 * the stored values of the fields not given), before anything is written; a refused edit writes nothing.
 */
export async function updateCustomFood(
  sql: Sql,
  id: string,
  patch: CustomFoodPatch,
  options: ClockOptions = {},
): Promise<CustomFood> {
  // The read, the macro check and the write run in one transaction, so two quick saves cannot both
  // pass the check against the same stored row.
  let result: CustomFood | undefined;
  await sql.transaction(async (tx) => {
    result = await applyCustomFoodUpdate(tx, id, patch, options);
  });
  if (!result) throw new Error('custom food update produced no result');
  return result;
}

async function applyCustomFoodUpdate(
  sql: Reader,
  id: string,
  patch: CustomFoodPatch,
  options: ClockOptions,
): Promise<CustomFood> {
  const current = await readRow(sql, id);
  if (!current) throw new CustomFoodNotFoundError(id);

  // Only the fields present in the patch are validated and written.
  const given: Partial<Record<Field, string | number | null>> = {};
  if (patch.name !== undefined) given.name = checkName(patch.name);
  if (patch.barcode !== undefined) given.barcode = checkBarcode(patch.barcode);
  if (patch.kcal !== undefined) given.kcal = checkKcal(patch.kcal);
  for (const field of MACRO_FIELDS) {
    if (patch[field] !== undefined) given[field] = checkNutrient(field, patch[field]);
  }

  // The macro rule is checked on the result: fields not in the patch keep their stored values.
  const stored = (field: MacroField): number | null =>
    given[field] !== undefined ? (given[field] as number | null) : current[field];
  checkMacroSum({
    proteinG: stored('proteinG'),
    carbsG: stored('carbsG'),
    fatG: stored('fatG'),
    fibreG: stored('fibreG'),
  });

  const barcode = given.barcode;
  if (typeof barcode === 'string') await checkBarcodeFree(sql, barcode, id);

  const entries = Object.entries(given) as [Field, string | number | null][];
  if (entries.length === 0) return current;

  const now = nowOr(options);
  const assignments = [...entries.map(([field]) => `${COLUMN[field]} = ?`), 'updated_at = ?'].join(', ');
  try {
    await sql.execute(`UPDATE custom_foods SET ${assignments} WHERE id = ?`, [
      ...entries.map(([, value]) => value),
      now,
      id,
    ]);
  } catch (error) {
    if (isBarcodeClash(error)) throw new CustomFoodInputError('Another custom food already uses this barcode.');
    throw error;
  }
  const updated = await readRow(sql, id);
  if (!updated) throw new CustomFoodNotFoundError(id);
  return updated;
}

async function setArchived(sql: Sql, id: string, archived: 0 | 1, options: ClockOptions): Promise<CustomFood> {
  const existing = await readRow(sql, id);
  if (!existing) throw new CustomFoodNotFoundError(id);
  await sql.execute('UPDATE custom_foods SET archived = ?, updated_at = ? WHERE id = ?', [
    archived,
    nowOr(options),
    id,
  ]);
  const updated = await readRow(sql, id);
  if (!updated) throw new CustomFoodNotFoundError(id);
  return updated;
}

/** Hides a custom food from `listCustomFoods` by default. The row and its barcode stay. */
export function archiveCustomFood(sql: Sql, id: string, options: ClockOptions = {}): Promise<CustomFood> {
  return setArchived(sql, id, 1, options);
}

/** Shows an archived custom food in `listCustomFoods` again. */
export function unarchiveCustomFood(sql: Sql, id: string, options: ClockOptions = {}): Promise<CustomFood> {
  return setArchived(sql, id, 0, options);
}

/** One custom food by id, archived or not; null if there is none. */
export function getCustomFood(sql: Sql, id: string): Promise<CustomFood | null> {
  return readRow(sql, id);
}

/** Custom foods by name. Archived foods are left out unless `includeArchived` is true. */
export async function listCustomFoods(
  sql: Sql,
  options: { includeArchived?: boolean } = {},
): Promise<CustomFood[]> {
  const where = options.includeArchived ? '' : 'WHERE archived = 0';
  const result = await sql.execute(
    `SELECT ${SELECT_COLUMNS} FROM custom_foods ${where} ORDER BY name COLLATE NOCASE, id`,
  );
  return result.rows.map(toCustomFood);
}
