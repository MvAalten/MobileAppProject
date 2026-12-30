/**
 * Meal presets: a named list of custom foods (grams and an optional portion label each) that the user
 * logs to a day in one tap. Data and API only, no screen. Schema: migration 0008 (`meal_presets`,
 * `meal_preset_items`); see docs/decisions.md, "Ticket: meal presets".
 *
 * Device-free: this module imports only the database type, the custom food type and the diary module.
 * New ids come from the caller (`options.randomBytes`), so the app passes the platform CSPRNG.
 *
 * Foods: every item points at a custom food. A food must exist and be active (not archived) when the
 * preset is created or its items are replaced, and again when the preset is logged. An archived or
 * missing food refuses the whole change and names the food; nothing is written.
 *
 * Logging: `logPreset` writes one diary entry per item for the day, in item order, through the diary's
 * insert rules. It appends to the day (existing entries are kept), and logging the same preset twice
 * adds the entries twice. The preset itself is not changed by logging.
 *
 * Removal: there is no delete function. `archivePreset` hides a preset from `listPresets` by default and
 * `logPreset` refuses an archived preset. A test checks the exports.
 */
import type { Database } from '@/db';
import type { RandomBytes } from './custom-foods';
import {
  checkDay,
  checkFoodId,
  checkGrams,
  checkPortionLabel,
  DiaryInputError,
  insertEntry,
  newDiaryEntryId,
  readFood,
} from './diary';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Database['connection'], 'execute'>;

export const PRESET_ID_PREFIX = 'mp-';
export const PRESET_ITEM_ID_PREFIX = 'mpi-';
export const PRESET_NAME_MAX_LENGTH = 80;
export const PRESET_ITEMS_MIN = 1;
export const PRESET_ITEMS_MAX = 50;

/** Thrown for input that breaks a rule; the message names the field or the item (1-based). */
export class MealPresetInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MealPresetInputError';
  }
}

/** Thrown when a preset id does not exist. */
export class MealPresetNotFoundError extends Error {
  constructor(id: string) {
    super(`No meal preset with id ${id}.`);
    this.name = 'MealPresetNotFoundError';
  }
}

/** Thrown when a preset is archived and so cannot be logged. Names the preset. */
export class MealPresetArchivedError extends Error {
  constructor(presetName: string) {
    super(`The meal preset "${presetName}" is archived, so it cannot be logged. Unarchive it first.`);
    this.name = 'MealPresetArchivedError';
  }
}

/** Thrown when a food of a preset is archived (or missing). Names the food, or its id when missing. */
export class MealPresetFoodError extends Error {
  constructor(foodName: string, reason: 'archived' | 'missing') {
    super(
      reason === 'archived'
        ? `"${foodName}" is archived, so it cannot be used in a meal preset. Unarchive it or take it out of the preset.`
        : `The food "${foodName}" was not found, so it cannot be used in a meal preset.`,
    );
    this.name = 'MealPresetFoodError';
  }
}

export type PresetOptions = {
  randomBytes: RandomBytes;
  /** ISO timestamp for `created_at` and `updated_at`; defaults to now. */
  now?: string;
};

export type ClockOptions = {
  /** ISO timestamp for `updated_at`; defaults to now. */
  now?: string;
};

export type MealPresetItemInput = {
  foodId: string;
  grams: number;
  /** Trimmed; empty or omitted means none. */
  portionLabel?: string | null;
};

export type MealPresetItem = {
  /** 0-based position in the preset. */
  position: number;
  foodId: string;
  foodSource: 'custom';
  /** The food's current name; null only if the food row is missing. */
  foodName: string | null;
  grams: number;
  portionLabel: string | null;
};

export type MealPreset = {
  id: string;
  name: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  items: MealPresetItem[];
};

export type MealPresetSummary = {
  id: string;
  name: string;
  archived: boolean;
  itemCount: number;
};

type CheckedItem = { foodId: string; grams: number; portionLabel: string | null };

// ---- rules -------------------------------------------------------------------------------------

function checkName(value: unknown): string {
  if (typeof value !== 'string') throw new MealPresetInputError('Name must be text.');
  if (value.includes('\u0000')) throw new MealPresetInputError('Name must not contain NUL characters.');
  const trimmed = value.trim();
  if (trimmed === '') throw new MealPresetInputError('Name must not be empty.');
  if ([...trimmed].length > PRESET_NAME_MAX_LENGTH) {
    throw new MealPresetInputError(`Name must be at most ${PRESET_NAME_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

/** Checks the item list. Grams and label use the diary's rules; their messages get the item number. */
function checkItems(value: unknown): CheckedItem[] {
  if (!Array.isArray(value)) throw new MealPresetInputError('Items must be a list.');
  if (value.length < PRESET_ITEMS_MIN || value.length > PRESET_ITEMS_MAX) {
    throw new MealPresetInputError(`A meal preset needs from ${PRESET_ITEMS_MIN} to ${PRESET_ITEMS_MAX} items.`);
  }
  return value.map((raw, index) => {
    const at = `Item ${index + 1}`;
    if (typeof raw !== 'object' || raw === null) throw new MealPresetInputError(`${at} must be an object.`);
    const item = raw as { foodId?: unknown; grams?: unknown; portionLabel?: unknown };
    try {
      return {
        foodId: checkFoodId(item.foodId),
        grams: checkGrams(item.grams),
        portionLabel: checkPortionLabel(item.portionLabel),
      };
    } catch (error) {
      if (error instanceof DiaryInputError) throw new MealPresetInputError(`${at}: ${error.message}`);
      throw error;
    }
  });
}

/** Every food must exist and be active. Checked before the first write of a change. */
async function requireActiveFoods(sql: Reader, items: { foodId: string }[]): Promise<void> {
  for (const item of items) {
    const food = await readFood(sql, 'custom', item.foodId);
    if (!food) throw new MealPresetFoodError(item.foodId, 'missing');
    if (food.archived) throw new MealPresetFoodError(food.name, 'archived');
  }
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function newId(prefix: string, randomBytes: RandomBytes): Promise<string> {
  const bytes = await randomBytes(16);
  if (bytes.length !== 16) throw new Error('Random source did not return 16 bytes.');
  return `${prefix}${hex(bytes)}`;
}

function nowOr(options: ClockOptions): string {
  return options.now ?? new Date().toISOString();
}

// ---- reads ---------------------------------------------------------------------------------------

type PresetHead = { id: string; name: string; archived: boolean; createdAt: string; updatedAt: string };

async function readHead(sql: Reader, id: string): Promise<PresetHead | null> {
  const result = await sql.execute(
    'SELECT id, name, archived, created_at, updated_at FROM meal_presets WHERE id = ?',
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    archived: row.archived === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** The preset row, or `MealPresetNotFoundError`. */
async function requirePreset(sql: Reader, id: string): Promise<PresetHead> {
  const head = await readHead(sql, id);
  if (!head) throw new MealPresetNotFoundError(id);
  return head;
}

async function readItems(sql: Reader, presetId: string): Promise<MealPresetItem[]> {
  const result = await sql.execute(
    `SELECT i.position, i.food_id, i.food_source, i.grams, i.portion_label, f.name AS food_name
       FROM meal_preset_items i
       LEFT JOIN custom_foods f ON i.food_source = 'custom' AND f.id = i.food_id
      WHERE i.preset_id = ?
      ORDER BY i.position`,
    [presetId],
  );
  return result.rows.map((row) => ({
    position: Number(row.position),
    foodId: String(row.food_id),
    foodSource: 'custom' as const,
    foodName: typeof row.food_name === 'string' ? row.food_name : null,
    grams: Number(row.grams),
    portionLabel: typeof row.portion_label === 'string' ? row.portion_label : null,
  }));
}

/** One preset with its items in position order, archived or not; null if there is none. */
export async function getPreset(sql: Reader, id: string): Promise<MealPreset | null> {
  const head = await readHead(sql, id);
  if (!head) return null;
  return { ...head, items: await readItems(sql, id) };
}

async function getPresetOrThrow(sql: Reader, id: string): Promise<MealPreset> {
  const preset = await getPreset(sql, id);
  if (!preset) throw new MealPresetNotFoundError(id);
  return preset;
}

/** Presets by name (case-insensitive, then id). Archived presets are left out unless `includeArchived`. */
export async function listPresets(
  sql: Reader,
  options: { includeArchived?: boolean } = {},
): Promise<MealPresetSummary[]> {
  const where = options.includeArchived ? '' : 'WHERE p.archived = 0';
  const result = await sql.execute(
    `SELECT p.id, p.name, p.archived, COUNT(i.id) AS item_count
       FROM meal_presets p
       LEFT JOIN meal_preset_items i ON i.preset_id = p.id
       ${where}
      GROUP BY p.id
      ORDER BY p.name COLLATE NOCASE, p.id`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    archived: row.archived === 1,
    itemCount: Number(row.item_count),
  }));
}

// ---- writes --------------------------------------------------------------------------------------

async function writeItems(sql: Reader, presetId: string, items: CheckedItem[], itemIds: string[]): Promise<void> {
  await sql.execute('DELETE FROM meal_preset_items WHERE preset_id = ?', [presetId]);
  for (let position = 0; position < items.length; position += 1) {
    const item = items[position]!;
    await sql.execute(
      `INSERT INTO meal_preset_items (id, preset_id, position, food_id, food_source, grams, portion_label)
       VALUES (?, ?, ?, ?, 'custom', ?, ?)`,
      [itemIds[position], presetId, position, item.foodId, item.grams, item.portionLabel],
    );
  }
}

async function newItemIds(count: number, randomBytes: RandomBytes): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) ids.push(await newId(PRESET_ITEM_ID_PREFIX, randomBytes));
  return ids;
}

/** Creates a preset (not archived) and returns it. Refused input, or an archived or missing food, writes nothing. */
export async function createPreset(
  sql: Sql,
  name: string,
  items: MealPresetItemInput[],
  options: PresetOptions,
): Promise<MealPreset> {
  const checkedName = checkName(name);
  const checked = checkItems(items);
  const id = await newId(PRESET_ID_PREFIX, options.randomBytes);
  const itemIds = await newItemIds(checked.length, options.randomBytes);
  const now = nowOr(options);
  await sql.transaction(async (tx) => {
    await requireActiveFoods(tx, checked);
    await tx.execute(
      'INSERT INTO meal_presets (id, name, archived, created_at, updated_at) VALUES (?, ?, 0, ?, ?)',
      [id, checkedName, now, now],
    );
    await writeItems(tx, id, checked, itemIds);
  });
  return getPresetOrThrow(sql, id);
}

/** Changes only the name (and `updated_at`). Unknown id: `MealPresetNotFoundError`. */
export async function renamePreset(sql: Sql, id: string, name: string, options: ClockOptions = {}): Promise<MealPreset> {
  const checkedName = checkName(name);
  await sql.transaction(async (tx) => {
    await requirePreset(tx, id);
    await tx.execute('UPDATE meal_presets SET name = ?, updated_at = ? WHERE id = ?', [checkedName, nowOr(options), id]);
  });
  return getPresetOrThrow(sql, id);
}

/**
 * Replaces the whole item list, in one transaction, with positions 0 to n-1. The name is not changed.
 * A refused list (a rule, or an archived or missing food) keeps the old items.
 */
export async function setPresetItems(
  sql: Sql,
  id: string,
  items: MealPresetItemInput[],
  options: PresetOptions,
): Promise<MealPreset> {
  const checked = checkItems(items);
  const itemIds = await newItemIds(checked.length, options.randomBytes);
  const now = nowOr(options);
  await sql.transaction(async (tx) => {
    await requirePreset(tx, id);
    await requireActiveFoods(tx, checked);
    await writeItems(tx, id, checked, itemIds);
    await tx.execute('UPDATE meal_presets SET updated_at = ? WHERE id = ?', [now, id]);
  });
  return getPresetOrThrow(sql, id);
}

async function setArchived(sql: Sql, id: string, archived: 0 | 1, options: ClockOptions): Promise<MealPreset> {
  const now = nowOr(options);
  await sql.transaction(async (tx) => {
    await requirePreset(tx, id);
    await tx.execute('UPDATE meal_presets SET archived = ?, updated_at = ? WHERE id = ?', [archived, now, id]);
  });
  return getPresetOrThrow(sql, id);
}

/** Hides a preset from `listPresets` by default and stops it being logged. The only way a preset leaves the list. */
export function archivePreset(sql: Sql, id: string, options: ClockOptions = {}): Promise<MealPreset> {
  return setArchived(sql, id, 1, options);
}

/** Shows an archived preset in `listPresets` again and lets it be logged. */
export function unarchivePreset(sql: Sql, id: string, options: ClockOptions = {}): Promise<MealPreset> {
  return setArchived(sql, id, 0, options);
}

/**
 * Logs a preset to a day: one diary entry per item, in item order, with the item's food, grams and
 * portion label. Appends to the day; existing entries are kept, and logging twice adds the entries twice
 * (no deduplication). Returns the number of entries written. The preset itself is not changed.
 *
 * Every food is checked before the first entry is written. An archived preset, or an archived or missing
 * food, refuses the whole log and writes nothing.
 */
export async function logPreset(sql: Sql, presetId: string, day: string, options: PresetOptions): Promise<number> {
  const checkedDay = checkDay(day);
  const now = nowOr(options);
  let logged = 0;
  await sql.transaction(async (tx) => {
    const head = await requirePreset(tx, presetId);
    if (head.archived) throw new MealPresetArchivedError(head.name);
    const items = await readItems(tx, presetId);
    await requireActiveFoods(tx, items);
    for (const item of items) {
      const id = await newDiaryEntryId(options.randomBytes);
      await insertEntry(tx, {
        id,
        day: checkedDay,
        foodId: item.foodId,
        source: item.foodSource,
        grams: item.grams,
        portionLabel: item.portionLabel,
        createdAt: now,
      });
      logged += 1;
    }
  });
  return logged;
}
