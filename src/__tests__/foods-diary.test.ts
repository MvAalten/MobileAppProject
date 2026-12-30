import { MIGRATIONS } from '@/db/migrations';
import * as diary from '@/food/diary';
import {
  archiveCustomFood,
  createCustomFood,
  getCustomFood,
  listCustomFoods,
  updateCustomFood,
} from '@/food/custom-foods';
import {
  copyDay,
  dayStatus,
  deleteEntry,
  DiaryEntryNotFoundError,
  DiaryFoodUnavailableError,
  DiaryInputError,
  getKcalGoal,
  listDay,
  logFood,
  setKcalGoal,
  updateEntry,
} from '@/food/diary';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions; the diary does not.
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

/** A database with migrations 1 to 7 applied, as migrate.ts applies them. */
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

/** A food with the given per-100 g values; omitted values are not given (NULL). */
function food(sql: MemorySql, name: string, values: Partial<Record<'kcal' | 'proteinG' | 'carbsG' | 'fatG' | 'fibreG', number>> = {}) {
  return createCustomFood(sql, { name, ...values }, opts());
}

async function rowCount(sql: MemorySql): Promise<number> {
  return Number((await sql.execute('SELECT count(*) AS n FROM food_diary_entries')).rows[0]?.n);
}

const oatmeal = {
  kcal: 370,
  proteinG: 12,
  carbsG: 60,
  fatG: 7,
  fibreG: 10,
};

describe('logging an entry', () => {
  it('returns a fd- id of 32 hex characters and stores the entry', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    const id = await logFood(sql, { day: DAY, foodId: f.id, grams: 50 }, opts());
    expect(id).toMatch(/^fd-[0-9a-f]{32}$/);
    const view = await listDay(sql, DAY);
    expect(view.entries.map((e) => e.id)).toEqual([id]);
    sql.close();
  });

  it('scales the food values by grams: value per 100 g times grams over 100', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 250, portionLabel: 'bowl' }, opts());
    const [entry] = (await listDay(sql, DAY)).entries;
    expect(entry).toMatchObject({
      day: DAY,
      foodId: f.id,
      foodSource: 'custom',
      foodName: 'Oats',
      grams: 250,
      portionLabel: 'bowl',
      kcal: 925,
      proteinG: 30,
      carbsG: 150,
      fatG: 17.5,
      fibreG: 25,
    });
    sql.close();
  });

  it('keeps a NULL nutrient NULL in the entry and makes the day total NULL, with 0 entries contributing', async () => {
    const sql = await openDatabase();
    const bar = await food(sql, 'Protein bar', { kcal: 400 });
    await logFood(sql, { day: DAY, foodId: bar.id, grams: 60 }, opts());
    const view = await listDay(sql, DAY);
    expect(view.entries[0]).toMatchObject({ kcal: 240, proteinG: null, carbsG: null, fatG: null, fibreG: null });
    expect(view.totals.proteinG).toEqual({ total: null, entriesWithValue: 0 });
    expect(view.totals.kcal).toEqual({ total: 240, entriesWithValue: 1 });
    sql.close();
  });

  it('adds the kcal of two foods in the day total', async () => {
    const sql = await openDatabase();
    const a = await food(sql, 'Rice', { kcal: 130 });
    const b = await food(sql, 'Olive oil', { kcal: 900 });
    await logFood(sql, { day: DAY, foodId: a.id, grams: 100 }, opts());
    await logFood(sql, { day: DAY, foodId: b.id, grams: 5 }, opts());
    const view = await listDay(sql, DAY);
    expect(view.totals.kcal).toEqual({ total: 175, entriesWithValue: 2 });
    sql.close();
  });

  it('a food whose protein is NULL does not make the total NULL for the other foods that give protein', async () => {
    const sql = await openDatabase();
    const a = await food(sql, 'Chicken', { kcal: 165, proteinG: 31 });
    const b = await food(sql, 'Mystery', { kcal: 100 });
    await logFood(sql, { day: DAY, foodId: a.id, grams: 100 }, opts());
    await logFood(sql, { day: DAY, foodId: b.id, grams: 100 }, opts());
    const view = await listDay(sql, DAY);
    expect(view.totals.proteinG).toEqual({ total: null, entriesWithValue: 1 });
    sql.close();
  });

  it('refuses a day that does not exist (2026-02-31) and writes nothing', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await expect(logFood(sql, { day: '2026-02-31', foodId: f.id, grams: 50 }, opts())).rejects.toThrow(
      'real calendar date',
    );
    await expect(logFood(sql, { day: '2026-02-31', foodId: f.id, grams: 50 }, opts())).rejects.toThrow(DiaryInputError);
    expect(await rowCount(sql)).toBe(0);
    sql.close();
  });

  it('accepts a leap day and refuses a non-leap 29 February and a malformed day', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await expect(logFood(sql, { day: '2028-02-29', foodId: f.id, grams: 50 }, opts())).resolves.toMatch(/^fd-/);
    await expect(logFood(sql, { day: '2026-02-29', foodId: f.id, grams: 50 }, opts())).rejects.toThrow(
      'real calendar date',
    );
    await expect(logFood(sql, { day: '2026-3-1', foodId: f.id, grams: 50 }, opts())).rejects.toThrow('YYYY-MM-DD');
    await expect(logFood(sql, { day: '2026-03-01T10:00', foodId: f.id, grams: 50 }, opts())).rejects.toThrow('YYYY-MM-DD');
    expect(await rowCount(sql)).toBe(1);
    sql.close();
  });

  it('enforces grams from 1 to 5000 with at most one decimal', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    for (const grams of [0, 0.5, 0.9, -10, 5000.5, 5001]) {
      await expect(logFood(sql, { day: DAY, foodId: f.id, grams }, opts())).rejects.toThrow(DiaryInputError);
    }
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: 12.25 }, opts())).rejects.toThrow('at most 1 decimal');
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: Number.NaN }, opts())).rejects.toThrow('finite');
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: '50' as unknown as number }, opts())).rejects.toThrow(
      'finite',
    );
    expect(await rowCount(sql)).toBe(0);

    await logFood(sql, { day: DAY, foodId: f.id, grams: 1 }, opts());
    await logFood(sql, { day: DAY, foodId: f.id, grams: 5000 }, opts());
    await logFood(sql, { day: DAY, foodId: f.id, grams: 12.3 }, opts());
    expect(await rowCount(sql)).toBe(3);
    sql.close();
  });

  it('refuses an unknown food and an archived food, names the archived one, and writes nothing', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Old yoghurt', { kcal: 60 });
    await archiveCustomFood(sql, f.id, { now: LATER });
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: 100 }, opts())).rejects.toThrow(
      '"Old yoghurt" is archived',
    );
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: 100 }, opts())).rejects.toThrow(DiaryFoodUnavailableError);
    await expect(logFood(sql, { day: DAY, foodId: 'cf-missing', grams: 100 }, opts())).rejects.toThrow(
      DiaryFoodUnavailableError,
    );
    expect(await rowCount(sql)).toBe(0);
    sql.close();
  });

  it('checks the portion label: trimmed, empty means none, at most 40 characters', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    const blank = await logFood(sql, { day: DAY, foodId: f.id, grams: 10, portionLabel: '   ' }, opts());
    const padded = await logFood(sql, { day: DAY, foodId: f.id, grams: 10, portionLabel: '  scoop  ' }, opts());
    const max = await logFood(sql, { day: DAY, foodId: f.id, grams: 10, portionLabel: 'a'.repeat(40) }, opts());
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: 10, portionLabel: 'a'.repeat(41) }, opts())).rejects.toThrow(
      'at most 40',
    );
    await expect(logFood(sql, { day: DAY, foodId: f.id, grams: 10, portionLabel: 'a\u0000b' }, opts())).rejects.toThrow(
      'NUL',
    );
    const entries = (await listDay(sql, DAY)).entries;
    expect(entries.find((e) => e.id === blank)?.portionLabel).toBeNull();
    expect(entries.find((e) => e.id === padded)?.portionLabel).toBe('scoop');
    expect(entries.find((e) => e.id === max)?.portionLabel).toHaveLength(40);
    sql.close();
  });
});

describe('listing a day', () => {
  it('lists entries in creation order, not in grams or food order', async () => {
    const sql = await openDatabase();
    const a = await food(sql, 'Apple', { kcal: 50 });
    const b = await food(sql, 'Banana', { kcal: 90 });
    const first = await logFood(sql, { day: DAY, foodId: b.id, grams: 120 }, opts('2026-03-01T08:00:00.000Z'));
    const second = await logFood(sql, { day: DAY, foodId: a.id, grams: 30 }, opts('2026-03-01T12:00:00.000Z'));
    const third = await logFood(sql, { day: DAY, foodId: a.id, grams: 200 }, opts('2026-03-01T12:00:00.000Z'));
    expect((await listDay(sql, DAY)).entries.map((e) => e.id)).toEqual([first, second, third]);
    sql.close();
  });

  it('shows the food name as it is now, and keeps an archived food in the day', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Skyr', { kcal: 63 });
    await logFood(sql, { day: DAY, foodId: f.id, grams: 200 }, opts());
    await updateCustomFood(sql, f.id, { name: 'Skyr natural', kcal: 65 }, { now: LATER });
    expect((await listDay(sql, DAY)).entries[0]).toMatchObject({ foodName: 'Skyr natural', kcal: 130 });
    await archiveCustomFood(sql, f.id, { now: LATER });
    const view = await listDay(sql, DAY);
    expect(view.entries[0]).toMatchObject({ foodName: 'Skyr natural', kcal: 130 });
    expect(view.totals.kcal.total).toBe(130);
    sql.close();
  });

  it('an empty day has no entries and totals of 0 with no unknowns', async () => {
    const sql = await openDatabase();
    const view = await listDay(sql, DAY);
    expect(view.entries).toEqual([]);
    expect(view.totals.kcal).toEqual({ total: 0, entriesWithValue: 0 });
    sql.close();
  });

  it('rounds the display to one decimal and leaves the stored grams and sums unchanged', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Seeds', { kcal: 1 });
    await logFood(sql, { day: DAY, foodId: f.id, grams: 33.3 }, opts());
    await logFood(sql, { day: DAY, foodId: f.id, grams: 33.3 }, opts());
    const view = await listDay(sql, DAY);
    expect(view.entries[0]?.kcal).toBe(0.3);
    expect(view.totals.kcal.total).toBe(0.7);
    expect((await sql.execute('SELECT grams FROM food_diary_entries WHERE day = ? LIMIT 1', [DAY])).rows[0]?.grams).toBe(33.3);
    sql.close();
  });

  it('only lists the requested day', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await logFood(sql, { day: OTHER_DAY, foodId: f.id, grams: 50 }, opts());
    expect((await listDay(sql, DAY)).entries).toEqual([]);
    sql.close();
  });
});

describe('updating and deleting one entry', () => {
  it('changes only the grams when only grams is given, and only the label when only the label is given', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    const id = await logFood(sql, { day: DAY, foodId: f.id, grams: 50, portionLabel: 'cup' }, opts());
    await updateEntry(sql, id, { grams: 80 });
    expect((await listDay(sql, DAY)).entries[0]).toMatchObject({ grams: 80, portionLabel: 'cup' });
    await updateEntry(sql, id, { portionLabel: 'bowl' });
    expect((await listDay(sql, DAY)).entries[0]).toMatchObject({ grams: 80, portionLabel: 'bowl', foodId: f.id });
    await updateEntry(sql, id, { portionLabel: null });
    expect((await listDay(sql, DAY)).entries[0]).toMatchObject({ grams: 80, portionLabel: null });
    sql.close();
  });

  it('refuses bad grams and an unknown id, and writes nothing', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    const id = await logFood(sql, { day: DAY, foodId: f.id, grams: 50 }, opts());
    await expect(updateEntry(sql, id, { grams: 0 })).rejects.toThrow(DiaryInputError);
    await expect(updateEntry(sql, id, { grams: 5.55 })).rejects.toThrow('at most 1 decimal');
    await expect(updateEntry(sql, 'fd-missing', { grams: 10 })).rejects.toThrow(DiaryEntryNotFoundError);
    expect((await listDay(sql, DAY)).entries[0]?.grams).toBe(50);
    sql.close();
  });

  it('deletes one entry and leaves the food and the other entries in place', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    const keep = await logFood(sql, { day: DAY, foodId: f.id, grams: 50 }, opts());
    const gone = await logFood(sql, { day: DAY, foodId: f.id, grams: 60 }, opts());
    await deleteEntry(sql, gone);
    expect((await listDay(sql, DAY)).entries.map((e) => e.id)).toEqual([keep]);
    expect(await getCustomFood(sql, f.id)).toMatchObject({ name: 'Oats', kcal: 370 });
    expect((await listCustomFoods(sql)).map((x) => x.id)).toEqual([f.id]);
    sql.close();
  });

  it('refuses an unknown id for delete and writes nothing', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 50 }, opts());
    await expect(deleteEntry(sql, 'fd-missing')).rejects.toThrow(DiaryEntryNotFoundError);
    expect(await rowCount(sql)).toBe(1);
    sql.close();
  });
});

describe('copying a day', () => {
  it('copies every entry in order with the same food, grams and label, created now, and returns the count', async () => {
    const sql = await openDatabase();
    const a = await food(sql, 'Apple', { kcal: 50 });
    const b = await food(sql, 'Banana', { kcal: 90 });
    await logFood(sql, { day: DAY, foodId: b.id, grams: 120, portionLabel: 'piece' }, opts('2026-03-01T08:00:00.000Z'));
    await logFood(sql, { day: DAY, foodId: a.id, grams: 30.5 }, opts('2026-03-01T12:00:00.000Z'));
    const before = (await listDay(sql, DAY)).entries;

    expect(await copyDay(sql, DAY, OTHER_DAY, opts(LATER))).toBe(2);

    const copied = (await listDay(sql, OTHER_DAY)).entries;
    expect(copied.map((e) => [e.foodId, e.grams, e.portionLabel, e.createdAt])).toEqual([
      [b.id, 120, 'piece', LATER],
      [a.id, 30.5, null, LATER],
    ]);
    expect(copied.map((e) => e.id)).not.toEqual(before.map((e) => e.id));
    expect(copied[0]?.kcal).toBe(108);
    sql.close();
  });

  it('leaves the source day unchanged', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 50 }, opts());
    const before = (await listDay(sql, DAY)).entries;
    await copyDay(sql, DAY, OTHER_DAY, opts(LATER));
    expect((await listDay(sql, DAY)).entries).toEqual(before);
    sql.close();
  });

  it('copies nothing and returns 0 for an empty day', async () => {
    const sql = await openDatabase();
    expect(await copyDay(sql, DAY, OTHER_DAY, opts(LATER))).toBe(0);
    expect(await rowCount(sql)).toBe(0);
    sql.close();
  });

  it('refuses the same day as source and target, and a bad day', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 50 }, opts());
    await expect(copyDay(sql, DAY, DAY, opts(LATER))).rejects.toThrow('must be different');
    await expect(copyDay(sql, DAY, '2026-02-31', opts(LATER))).rejects.toThrow('real calendar date');
    expect(await rowCount(sql)).toBe(1);
    sql.close();
  });

  it('refuses the whole day when one food is archived, names the food, and writes nothing', async () => {
    const sql = await openDatabase();
    const ok = await food(sql, 'Oats', oatmeal);
    const old = await food(sql, 'Old bar', { kcal: 300 });
    await logFood(sql, { day: DAY, foodId: ok.id, grams: 50 }, opts());
    await logFood(sql, { day: DAY, foodId: old.id, grams: 40 }, opts());
    await archiveCustomFood(sql, old.id, { now: LATER });

    await expect(copyDay(sql, DAY, OTHER_DAY, opts(LATER))).rejects.toThrow('"Old bar" is archived');
    expect((await listDay(sql, OTHER_DAY)).entries).toEqual([]);
    expect(await rowCount(sql)).toBe(2);
    sql.close();
  });
});

describe('calorie goal', () => {
  it('is null when unset, and a value from 500 to 10000 is stored under the kcal_goal app_meta key', async () => {
    const sql = await openDatabase();
    expect(await getKcalGoal(sql)).toBeNull();
    await setKcalGoal(sql, 2000);
    expect(await getKcalGoal(sql)).toBe(2000);
    expect((await sql.execute("SELECT value FROM app_meta WHERE key = 'kcal_goal'")).rows).toEqual([{ value: '2000' }]);
    await setKcalGoal(sql, 500);
    expect(await getKcalGoal(sql)).toBe(500);
    await setKcalGoal(sql, 10000);
    expect(await getKcalGoal(sql)).toBe(10000);
    sql.close();
  });

  it('clears the goal with null, so it reads as null again', async () => {
    const sql = await openDatabase();
    await setKcalGoal(sql, 1800);
    await setKcalGoal(sql, null);
    expect(await getKcalGoal(sql)).toBeNull();
    expect((await sql.execute("SELECT count(*) AS n FROM app_meta WHERE key = 'kcal_goal'")).rows[0]?.n).toBe(0);
    sql.close();
  });

  it('refuses anything else with a clear message and keeps the old goal', async () => {
    const sql = await openDatabase();
    await setKcalGoal(sql, 2100);
    for (const bad of [499, 10001, 2000.5, Number.NaN, Number.POSITIVE_INFINITY, '2000', undefined, 0, -1]) {
      await expect(setKcalGoal(sql, bad as unknown as number)).rejects.toThrow(
        'whole number from 500 to 10000 kcal',
      );
    }
    expect(await getKcalGoal(sql)).toBe(2100);
    sql.close();
  });
});

describe('day status', () => {
  it('gives the total, the goal and goal minus total', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await setKcalGoal(sql, 2000);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 100 }, opts());
    expect(await dayStatus(sql, DAY)).toEqual({ totalKcal: 370, goalKcal: 2000, differenceKcal: 1630 });
    sql.close();
  });

  it('gives a null difference when a total is unknown, and the goal is still shown', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'No kcal given', { proteinG: 5 });
    await setKcalGoal(sql, 2000);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 100 }, opts());
    expect(await dayStatus(sql, DAY)).toEqual({ totalKcal: null, goalKcal: 2000, differenceKcal: null });
    sql.close();
  });

  it('gives a null goal and a null difference when no goal is set', async () => {
    const sql = await openDatabase();
    const f = await food(sql, 'Oats', oatmeal);
    await logFood(sql, { day: DAY, foodId: f.id, grams: 100 }, opts());
    expect(await dayStatus(sql, DAY)).toEqual({ totalKcal: 370, goalKcal: null, differenceKcal: null });
    sql.close();
  });
});

describe('the module exports no delete of a food', () => {
  it('exports no function that deletes a food', () => {
    const destructive = /deleteFood|removeFood|purge|destroy|dropFood/i;
    expect(Object.keys(diary).filter((name) => destructive.test(name))).toEqual([]);
  });
});
