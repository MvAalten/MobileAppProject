import { MIGRATIONS } from '@/db/migrations';
import { createCustomFood, archiveCustomFood, type CustomFood } from '@/food/custom-foods';
import * as presets from '@/food/presets';
import {
  archivePreset,
  createPreset,
  getPreset,
  listPresets,
  logPreset,
  MealPresetArchivedError,
  MealPresetFoodError,
  MealPresetInputError,
  MealPresetNotFoundError,
  renamePreset,
  setPresetItems,
  unarchivePreset,
} from '@/food/presets';
import { listDay, logFood } from '@/food/diary';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions; the presets do not.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const NOW = '2026-03-01T10:00:00.000Z';
const LATER = '2026-03-01T11:00:00.000Z';
const DAY = '2026-03-01';
const OTHER_DAY = '2026-03-02';

/** Random bytes from a counter: unique and deterministic, no platform. */
let randomCounter = 0;
const countingRandom = async (count: number) => {
  randomCounter += 1;
  return new Uint8Array(count).fill(randomCounter);
};
const opts = (now = NOW) => ({ randomBytes: countingRandom, now });

beforeEach(() => {
  randomCounter = 0;
});

/** A database with migrations 1 to 8 applied, as migrate.ts applies them. */
async function openDatabase(): Promise<MemorySql> {
  const sql = openMemorySql();
  for (const migration of MIGRATIONS) {
    await sql.transaction(async (tx) => {
      await migration.up(tx);
      await tx.execute(`PRAGMA user_version = ${migration.version}`);
    });
  }
  return sql;
}

function food(sql: MemorySql, name: string, kcal = 100): Promise<CustomFood> {
  return createCustomFood(sql, { name, kcal }, opts());
}

async function counts(sql: MemorySql): Promise<{ presets: number; items: number; entries: number }> {
  const one = async (text: string) => Number((await sql.execute(text)).rows[0]?.n);
  return {
    presets: await one('SELECT count(*) AS n FROM meal_presets'),
    items: await one('SELECT count(*) AS n FROM meal_preset_items'),
    entries: await one('SELECT count(*) AS n FROM food_diary_entries'),
  };
}

const item = (foodId: string, grams = 100, portionLabel?: string | null) => ({ foodId, grams, portionLabel });

describe('creating and reading a preset', () => {
  it('stores the name and the items in order, and reads them back in position order', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const milk = await food(sql, 'Milk');
    const preset = await createPreset(
      sql,
      '  Breakfast  ',
      [item(oats.id, 50, ' bowl '), item(milk.id, 250, '')],
      opts(),
    );
    expect(preset.id).toMatch(/^mp-[0-9a-f]{32}$/);
    expect(preset).toMatchObject({ name: 'Breakfast', archived: false, createdAt: NOW, updatedAt: NOW });
    expect(preset.items.map((i) => [i.position, i.foodId, i.foodName, i.grams, i.portionLabel])).toEqual([
      [0, oats.id, 'Oats', 50, 'bowl'],
      [1, milk.id, 'Milk', 250, null],
    ]);
    expect(preset.items[0]?.foodSource).toBe('custom');
    expect(await getPreset(sql, preset.id)).toEqual(preset);
    expect(await getPreset(sql, 'mp-missing')).toBeNull();
    sql.close();
  });

  it('accepts the bounds: a 1-character name, a 80-character name, 1 item and 50 items', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    await expect(createPreset(sql, 'x', [item(f.id)], opts())).resolves.toBeDefined();
    await expect(createPreset(sql, 'a'.repeat(80), [item(f.id)], opts())).resolves.toBeDefined();
    const fifty = Array.from({ length: 50 }, () => item(f.id));
    const preset = await createPreset(sql, 'Full', fifty, opts());
    expect(preset.items).toHaveLength(50);
    expect(preset.items[49]?.position).toBe(49);
    sql.close();
  });

  it('refuses bad names (empty, 81 characters, NUL) and writes nothing', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    const before = await counts(sql);
    await expect(createPreset(sql, '   ', [item(f.id)], opts())).rejects.toThrow(MealPresetInputError);
    await expect(createPreset(sql, 'a'.repeat(81), [item(f.id)], opts())).rejects.toThrow(/at most 80/);
    await expect(createPreset(sql, 'Bad\u0000name', [item(f.id)], opts())).rejects.toThrow(/NUL/);
    expect(await counts(sql)).toEqual(before);
    sql.close();
  });

  it('refuses bad item lists: 0 items, 51 items, grams 0, 5001, 1.25 grams, bad label; nothing is written', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    const before = await counts(sql);
    await expect(createPreset(sql, 'Empty', [], opts())).rejects.toThrow(/from 1 to 50 items/);
    await expect(createPreset(sql, 'Many', Array.from({ length: 51 }, () => item(f.id)), opts())).rejects.toThrow(
      /from 1 to 50 items/,
    );
    await expect(createPreset(sql, 'Zero', [item(f.id, 0)], opts())).rejects.toThrow(/Item 1: Grams must be from 1 to 5000/);
    await expect(createPreset(sql, 'Big', [item(f.id), item(f.id, 5001)], opts())).rejects.toThrow(/Item 2/);
    await expect(createPreset(sql, 'Decimal', [item(f.id, 1.25)], opts())).rejects.toThrow(/at most 1 decimal/);
    await expect(createPreset(sql, 'Label', [item(f.id, 10, 'a'.repeat(41))], opts())).rejects.toThrow(
      /at most 40/,
    );
    expect(await counts(sql)).toEqual(before);
    sql.close();
  });

  it('refuses an archived food in the list, names it, and writes nothing (not even the valid items)', async () => {
    const sql = await openDatabase();
    const good = await food(sql, 'Rice');
    const old = await food(sql, 'Old bar');
    await archiveCustomFood(sql, old.id, opts());
    const before = await counts(sql);
    await expect(createPreset(sql, 'Lunch', [item(good.id), item(old.id)], opts())).rejects.toThrow(
      /"Old bar" is archived/,
    );
    await expect(createPreset(sql, 'Lunch', [item(good.id), item(old.id)], opts())).rejects.toBeInstanceOf(
      MealPresetFoodError,
    );
    expect(await counts(sql)).toEqual(before);
    sql.close();
  });

  it('refuses a missing food and names its id', async () => {
    const sql = await openDatabase();
    await expect(createPreset(sql, 'Ghost', [item('cf-nope')], opts())).rejects.toThrow(/cf-nope/);
    sql.close();
  });
});

describe('listing, renaming and replacing items', () => {
  it('lists presets by name, then id, with item counts, and leaves archived ones out by default', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    const b = await createPreset(sql, 'breakfast', [item(f.id), item(f.id)], opts());
    const a = await createPreset(sql, 'Apples', [item(f.id)], opts());
    const z = await createPreset(sql, 'Zed', [item(f.id)], opts());
    await archivePreset(sql, z.id, opts());
    expect(await listPresets(sql)).toEqual([
      { id: a.id, name: 'Apples', archived: false, itemCount: 1 },
      { id: b.id, name: 'breakfast', archived: false, itemCount: 2 },
    ]);
    expect((await listPresets(sql, { includeArchived: true })).map((p) => p.name)).toEqual([
      'Apples',
      'breakfast',
      'Zed',
    ]);
    sql.close();
  });

  it('renames only the name', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    const created = await createPreset(sql, 'Old', [item(f.id, 40, 'two')], opts());
    const renamed = await renamePreset(sql, created.id, ' New name ', opts(LATER));
    expect(renamed).toEqual({ ...created, name: 'New name', updatedAt: LATER });
    await expect(renamePreset(sql, created.id, '', opts())).rejects.toThrow(MealPresetInputError);
    expect((await getPreset(sql, created.id))?.name).toBe('New name');
    sql.close();
  });

  it('replaces the item list with positions 0 to n-1, and keeps the old list when the change is refused', async () => {
    const sql = await openDatabase();
    const a = await food(sql, 'A');
    const b = await food(sql, 'B');
    const old = await food(sql, 'Old');
    const created = await createPreset(sql, 'Meal', [item(a.id, 10), item(b.id, 20)], opts());
    await archiveCustomFood(sql, old.id, opts());

    await expect(setPresetItems(sql, created.id, [item(b.id, 5), item(old.id, 5)], opts(LATER))).rejects.toThrow(
      /"Old" is archived/,
    );
    await expect(setPresetItems(sql, created.id, [item(b.id, 0)], opts(LATER))).rejects.toThrow(/Item 1/);
    expect((await getPreset(sql, created.id))?.items.map((i) => [i.foodId, i.grams])).toEqual([
      [a.id, 10],
      [b.id, 20],
    ]);

    const replaced = await setPresetItems(sql, created.id, [item(b.id, 5, 'sachet')], opts(LATER));
    expect(replaced.name).toBe('Meal');
    expect(replaced.items).toEqual([
      { position: 0, foodId: b.id, foodSource: 'custom', foodName: 'B', grams: 5, portionLabel: 'sachet' },
    ]);
    expect(replaced.updatedAt).toBe(LATER);
    expect((await counts(sql)).items).toBe(1);
    sql.close();
  });

  it('refuses an unknown preset id with a named error', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    await expect(renamePreset(sql, 'mp-unknown', 'x', opts())).rejects.toThrow(MealPresetNotFoundError);
    await expect(setPresetItems(sql, 'mp-unknown', [item(f.id)], opts())).rejects.toThrow(/mp-unknown/);
    await expect(archivePreset(sql, 'mp-unknown', opts())).rejects.toThrow(MealPresetNotFoundError);
    await expect(unarchivePreset(sql, 'mp-unknown', opts())).rejects.toThrow(MealPresetNotFoundError);
    sql.close();
  });
});

describe('archiving', () => {
  it('hides an archived preset from the default list and refuses to log it', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    const preset = await createPreset(sql, 'Old meal', [item(f.id)], opts());
    const archived = await archivePreset(sql, preset.id, opts(LATER));
    expect(archived.archived).toBe(true);
    expect(await listPresets(sql)).toEqual([]);
    await expect(logPreset(sql, preset.id, DAY, opts())).rejects.toThrow(MealPresetArchivedError);
    await expect(logPreset(sql, preset.id, DAY, opts())).rejects.toThrow(/"Old meal" is archived/);
    expect((await listDay(sql, DAY)).entries).toEqual([]);

    await unarchivePreset(sql, preset.id, opts());
    expect(await listPresets(sql)).toHaveLength(1);
    expect(await logPreset(sql, preset.id, DAY, opts())).toBe(1);
    sql.close();
  });
});

describe('logging a preset to a day', () => {
  it('creates one entry per item in item order, with the same food, grams and portion labels', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const milk = await food(sql, 'Milk');
    const preset = await createPreset(
      sql,
      'Breakfast',
      [item(oats.id, 50, 'bowl'), item(milk.id, 250.5), item(oats.id, 10, null)],
      opts(),
    );
    const before = await getPreset(sql, preset.id);

    expect(await logPreset(sql, preset.id, DAY, opts(LATER))).toBe(3);

    const entries = (await listDay(sql, DAY)).entries;
    expect(entries.map((e) => [e.foodId, e.grams, e.portionLabel, e.createdAt])).toEqual([
      [oats.id, 50, 'bowl', LATER],
      [milk.id, 250.5, null, LATER],
      [oats.id, 10, null, LATER],
    ]);
    expect(entries.every((e) => e.id.startsWith('fd-') && e.foodSource === 'custom')).toBe(true);
    expect(new Set(entries.map((e) => e.id)).size).toBe(3);
    // The preset is not changed by logging.
    expect(await getPreset(sql, preset.id)).toEqual(before);
    sql.close();
  });

  it('appends to a day that already has entries, and keeps them', async () => {
    const sql = await openDatabase();
    const egg = await food(sql, 'Egg');
    const toast = await food(sql, 'Toast');
    const existing = await logFood(sql, { day: DAY, foodId: toast.id, grams: 60 }, opts());
    const preset = await createPreset(sql, 'Eggs', [item(egg.id, 120)], opts());

    await logPreset(sql, preset.id, DAY, opts(LATER));

    const entries = (await listDay(sql, DAY)).entries;
    expect(entries.map((e) => [e.id === existing, e.foodName, e.grams])).toEqual([
      [true, 'Toast', 60],
      [false, 'Egg', 120],
    ]);
    expect(await logPreset(sql, preset.id, OTHER_DAY, opts())).toBe(1);
    expect((await listDay(sql, OTHER_DAY)).entries).toHaveLength(1);
    sql.close();
  });

  it('logging the same preset twice doubles the entries (not deduplicated)', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg', 150);
    const preset = await createPreset(sql, 'Two eggs', [item(f.id, 60), item(f.id, 60)], opts());
    await logPreset(sql, preset.id, DAY, opts());
    await logPreset(sql, preset.id, DAY, opts());
    const view = await listDay(sql, DAY);
    expect(view.entries).toHaveLength(4);
    expect(view.totals.kcal.total).toBe(360);
    sql.close();
  });

  it('refuses a food archived after the preset was made, names it, and writes nothing', async () => {
    const sql = await openDatabase();
    const rice = await food(sql, 'Rice');
    const bar = await food(sql, 'Bar');
    const preset = await createPreset(sql, 'Lunch', [item(rice.id), item(bar.id)], opts());
    await archiveCustomFood(sql, bar.id, opts());
    const before = await counts(sql);

    await expect(logPreset(sql, preset.id, DAY, opts())).rejects.toThrow(/"Bar" is archived/);
    expect(await counts(sql)).toEqual(before);
    expect((await listDay(sql, DAY)).entries).toEqual([]);
    sql.close();
  });

  it('refuses an invalid day and an unknown preset, and writes nothing', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Egg');
    const preset = await createPreset(sql, 'Eggs', [item(f.id)], opts());
    await expect(logPreset(sql, preset.id, '2026-02-31', opts())).rejects.toThrow(/real calendar date/);
    await expect(logPreset(sql, 'mp-unknown', DAY, opts())).rejects.toThrow(MealPresetNotFoundError);
    expect((await counts(sql)).entries).toBe(0);
    sql.close();
  });
});

describe('the API surface', () => {
  it('has no delete function (archive is the only removal)', () => {
    const names = Object.keys(presets);
    expect(names.filter((name) => /delete|remove|drop|purge/i.test(name))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['createPreset', 'archivePreset', 'logPreset']));
  });
});
