import { MIGRATIONS } from '@/db/migrations';
import { archiveCustomFood, createCustomFood, type CustomFood } from '@/food/custom-foods';
import { DiaryInputError, listDay, logFood } from '@/food/diary';
import {
  canCopy,
  CopyFromDayError,
  copySelectedEntries,
  copySummaryText,
  defaultSelection,
  defaultSourceDay,
  readSourceDay,
  setAllSelection,
  toggleSelection,
} from '@/food/copy-from-day-view-model';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions; the copy does not.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const NOW = '2026-03-01T10:00:00.000Z';
const LATER = '2026-03-01T11:00:00.000Z';
const SOURCE = '2026-03-01';
const TARGET = '2026-03-02';

let randomCounter = 0;
const countingRandom = async (count: number) => {
  randomCounter += 1;
  return new Uint8Array(count).fill(randomCounter);
};
const opts = (now = NOW) => ({ randomBytes: countingRandom, now });

beforeEach(() => {
  randomCounter = 0;
});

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

function food(sql: MemorySql, name: string, kcal: number | null = 100): Promise<CustomFood> {
  return createCustomFood(sql, { name, kcal }, opts());
}

async function rowsOn(sql: MemorySql, day: string) {
  return (await listDay(sql, day)).entries;
}

async function count(sql: MemorySql, day: string): Promise<number> {
  return (await rowsOn(sql, day)).length;
}

describe('copying checked entries into the shown day', () => {
  it('appends only the checked entries, in source order, and reports how many it wrote', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const milk = await food(sql, 'Milk');
    const bread = await food(sql, 'Bread');
    await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50, portionLabel: 'bowl' }, opts());
    await logFood(sql, { day: SOURCE, foodId: milk.id, grams: 250 }, opts());
    await logFood(sql, { day: SOURCE, foodId: bread.id, grams: 60 }, opts());
    await logFood(sql, { day: TARGET, foodId: bread.id, grams: 30 }, opts());

    const source = await rowsOn(sql, SOURCE);
    const picked = [source[2].id, source[0].id];
    const copied = await copySelectedEntries(
      sql,
      { fromDay: SOURCE, toDay: TARGET, entryIds: picked },
      opts(LATER),
    );

    expect(copied).toBe(2);
    const target = await rowsOn(sql, TARGET);
    expect(target).toHaveLength(3);
    // Existing entry kept first, then the copies in the source's creation order (Oats, then Bread).
    expect(target.slice(1).map((e) => [e.foodName, e.grams, e.portionLabel])).toEqual([
      ['Oats', 50, 'bowl'],
      ['Bread', 60, null],
    ]);
    expect(target[1].id).not.toBe(source[0].id);
  });

  it('never writes to the source day: its entries are unchanged after a copy', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    const before = await rowsOn(sql, SOURCE);

    await copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [before[0].id] }, opts());

    expect(await rowsOn(sql, SOURCE)).toEqual(before);
  });

  it('refuses a checked entry whose grams changed after the list was read, and writes nothing', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const id = await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 200 }, opts());

    // The user saw 50 g; the row now holds 200 g.
    await expect(
      copySelectedEntries(
        sql,
        {
          fromDay: SOURCE,
          toDay: TARGET,
          entryIds: [id],
          seen: [{ id, grams: 50, portionLabel: null }],
        },
        opts(),
      ),
    ).rejects.toBeInstanceOf(CopyFromDayError);
    expect(await count(sql, TARGET)).toBe(0);
  });

  it('copies when the listed grams and portion label still match the row', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const id = await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50, portionLabel: 'bowl' }, opts());
    const copied = await copySelectedEntries(
      sql,
      { fromDay: SOURCE, toDay: TARGET, entryIds: [id], seen: [{ id, grams: 50, portionLabel: 'bowl' }] },
      opts(),
    );
    expect(copied).toBe(1);
  });

  it('is append-only: copying the same entries again adds them again', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const id = await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    await copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [id] }, opts());
    await copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [id] }, opts());
    expect(await count(sql, TARGET)).toBe(2);
    expect(await count(sql, SOURCE)).toBe(1);
  });

  it('keeps an unknown nutrient unknown on the copy, never zero', async () => {
    const sql = await openDatabase();
    const nokcal = await food(sql, 'Mystery', null);
    const id = await logFood(sql, { day: SOURCE, foodId: nokcal.id, grams: 120 }, opts());
    await copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [id] }, opts());

    const view = await listDay(sql, TARGET);
    expect(view.entries[0].kcal).toBeNull();
    expect(view.totals.kcal.total).toBeNull();
    expect(view.totals.kcal.entriesWithValue).toBe(0);
  });

  it('copies nothing and writes nothing for an empty selection', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    expect(await copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [] }, opts())).toBe(0);
    expect(await count(sql, TARGET)).toBe(0);
  });

  it('refuses the same day as source and target', async () => {
    const sql = await openDatabase();
    await expect(
      copySelectedEntries(sql, { fromDay: SOURCE, toDay: SOURCE, entryIds: ['fd-x'] }, opts()),
    ).rejects.toBeInstanceOf(DiaryInputError);
  });

  it('refuses a selected entry that is no longer on the source day, and writes nothing', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const milk = await food(sql, 'Milk');
    const kept = await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    await logFood(sql, { day: TARGET, foodId: milk.id, grams: 10 }, opts());

    await expect(
      copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [kept, 'fd-gone'] }, opts()),
    ).rejects.toBeInstanceOf(CopyFromDayError);
    expect(await count(sql, TARGET)).toBe(1);
  });
});

describe('archived and missing foods', () => {
  it('lists an entry of an archived food as not copyable, with the reason', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const old = await food(sql, 'Old bar');
    await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    await logFood(sql, { day: SOURCE, foodId: old.id, grams: 40 }, opts());
    await archiveCustomFood(sql, old.id, { now: LATER });

    const rows = await readSourceDay(sql, SOURCE);
    const archivedRow = rows.find((row) => row.foodName === 'Old bar');
    expect(archivedRow).toMatchObject({ archived: true, copyable: false, missing: false });
    expect(archivedRow?.reason).toMatch(/archived/);
    expect(rows.find((row) => row.foodName === 'Oats')).toMatchObject({ copyable: true, reason: null });
    // Not checked by default, and toggling it does nothing.
    const selected = defaultSelection(rows);
    expect(selected.has(archivedRow!.id)).toBe(false);
    expect(toggleSelection(selected, rows, archivedRow!.id).has(archivedRow!.id)).toBe(false);
  });

  it('refuses the whole copy, naming the archived food, when one is selected', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    const old = await food(sql, 'Old bar');
    const oatsId = await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    const oldId = await logFood(sql, { day: SOURCE, foodId: old.id, grams: 40 }, opts());
    await archiveCustomFood(sql, old.id, { now: LATER });

    await expect(
      copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [oatsId, oldId] }, opts()),
    ).rejects.toThrow(/Old bar/);
    await expect(
      copySelectedEntries(sql, { fromDay: SOURCE, toDay: TARGET, entryIds: [oatsId, oldId] }, opts()),
    ).rejects.toThrow(/is archived, so it cannot be copied/);
    expect(await count(sql, TARGET)).toBe(0);
  });
});

describe('pure rules', () => {
  it('offers the day before the shown day first, never the shown day', () => {
    expect(defaultSourceDay('2026-03-01')).toBe('2026-02-28');
    expect(defaultSourceDay('2026-01-01')).toBe('2025-12-31');
  });

  it('checks every copyable entry by default and can set all on or off', async () => {
    const sql = await openDatabase();
    const oats = await food(sql, 'Oats');
    await logFood(sql, { day: SOURCE, foodId: oats.id, grams: 50 }, opts());
    const rows = await readSourceDay(sql, SOURCE);
    expect(defaultSelection(rows).size).toBe(1);
    expect(setAllSelection(rows, false).size).toBe(0);
    expect(setAllSelection(rows, true).size).toBe(1);
  });

  it('allows copy only for a different day with something checked and nothing running', () => {
    expect(canCopy(SOURCE, TARGET, 1, false)).toBe(true);
    expect(canCopy(TARGET, TARGET, 1, false)).toBe(false);
    expect(canCopy(SOURCE, TARGET, 0, false)).toBe(false);
    expect(canCopy(SOURCE, TARGET, 1, true)).toBe(false);
  });

  it('says how many entries were copied, in words', () => {
    expect(copySummaryText(0, TARGET)).toBe('Nothing was copied.');
    expect(copySummaryText(1, TARGET)).toBe('Copied 1 entry to 2026-03-02.');
    expect(copySummaryText(3, TARGET)).toBe('Copied 3 entries to 2026-03-02.');
  });
});
