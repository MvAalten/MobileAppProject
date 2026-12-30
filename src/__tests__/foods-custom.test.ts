import { MIGRATIONS } from '@/db/migrations';
import * as food from '@/food/custom-foods';
import {
  archiveCustomFood,
  createCustomFood,
  CustomFoodInputError,
  CustomFoodNotFoundError,
  getCustomFood,
  listCustomFoods,
  unarchiveCustomFood,
  updateCustomFood,
} from '@/food/custom-foods';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// migrate.ts imports the real native module for its default file functions; the foods module does not.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const CREATED = '2026-02-01T10:00:00.000Z';
const LATER = '2026-02-02T10:00:00.000Z';

/** Random bytes from a counter: unique, deterministic, no Math.random and no platform. */
let randomCounter = 0;
const countingRandom = async (count: number) => {
  randomCounter += 1;
  return new Uint8Array(count).fill(randomCounter);
};

beforeEach(() => {
  randomCounter = 0;
});

/** The real migrations 1 to 6, applied as migrate.ts applies them (one transaction each). */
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

const valid = {
  name: '  Skyr Natural  ',
  kcal: 63,
  proteinG: 11,
  carbsG: 4,
  fatG: 0.2,
  fibreG: 0,
};

/** Creates a food with the test random source and a fixed clock. */
function create(sql: MemorySql, input: food.CustomFoodInput = valid) {
  return createCustomFood(sql, input, { randomBytes: countingRandom, now: CREATED });
}

describe('create and read back a custom food', () => {
  it('stores the trimmed name and values, returns the food, and reads it back the same', async () => {
    const sql = await openDatabase();
    const created = await create(sql);
    expect(created).toEqual({
      id: `cf-${'01'.repeat(16)}`,
      name: 'Skyr Natural',
      barcode: null,
      kcal: 63,
      proteinG: 11,
      carbsG: 4,
      fatG: 0.2,
      fibreG: 0,
      archived: false,
      createdAt: CREATED,
      updatedAt: CREATED,
    });
    expect(await getCustomFood(sql, created.id)).toEqual(created);
    sql.close();
  });

  it('gives every food a different id of cf- plus 32 lower-case hex characters', async () => {
    const sql = await openDatabase();
    const randomBytes = countingRandom;
    const a = await createCustomFood(sql, valid, { randomBytes, now: CREATED });
    const b = await createCustomFood(sql, { ...valid, name: 'Other' }, { randomBytes, now: CREATED });
    expect(a.id).toMatch(/^cf-[0-9a-f]{32}$/);
    expect(b.id).toMatch(/^cf-[0-9a-f]{32}$/);
    expect(a.id).not.toBe(b.id);
    sql.close();
  });

  it('returns null for an unknown id', async () => {
    const sql = await openDatabase();
    expect(await getCustomFood(sql, 'cf-missing')).toBeNull();
    sql.close();
  });

  it('a nutrient not given stays null, not zero, and in the database too', async () => {
    const sql = await openDatabase();
    const created = await create(sql, { name: 'Protein bar', proteinG: 20 });
    expect(created).toMatchObject({ kcal: null, proteinG: 20, carbsG: null, fatG: null, fibreG: null });
    const raw = (await sql.execute('SELECT kcal, carbs_g, fat_g, fibre_g FROM custom_foods WHERE id = ?', [
      created.id,
    ])).rows[0];
    expect(raw).toEqual({ kcal: null, carbs_g: null, fat_g: null, fibre_g: null });
    sql.close();
  });

  it('an explicit zero is kept as zero, which is different from not given', async () => {
    const sql = await openDatabase();
    const created = await create(sql, { name: 'Water', kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fibreG: 0 });
    expect(created).toMatchObject({ kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fibreG: 0 });
    sql.close();
  });
});

describe('name bounds', () => {
  it('refuses an empty name and a name of only spaces', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, name: '' })).rejects.toThrow('Name must not be empty.');
    await expect(create(sql, { ...valid, name: '   ' })).rejects.toThrow(CustomFoodInputError);
    sql.close();
  });

  it('refuses 81 characters and accepts exactly 80', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, name: 'a'.repeat(81) })).rejects.toThrow('at most 80 characters');
    await expect(create(sql, { ...valid, name: 'a'.repeat(80) })).resolves.toMatchObject({ name: 'a'.repeat(80) });
    sql.close();
  });

  it('counts code points: 80 emoji is accepted and 81 is refused', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, name: '😀'.repeat(80) })).resolves.toBeTruthy();
    await expect(create(sql, { ...valid, name: '😀'.repeat(81) })).rejects.toThrow('at most 80');
    sql.close();
  });

  it('refuses a NUL character anywhere in the name', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, name: 'Oat\u0000milk' })).rejects.toThrow('must not contain NUL');
    await expect(create(sql, { ...valid, name: '\u0000' })).rejects.toThrow('must not contain NUL');
    sql.close();
  });

  it('refuses a name that is not text', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, name: 42 as unknown as string })).rejects.toThrow('Name must be text.');
    sql.close();
  });
});

describe('nutrient bounds', () => {
  it('refuses a negative value', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, carbsG: -1 })).rejects.toThrow('Carbohydrate must be from 0 to 1000');
    sql.close();
  });

  it('refuses 1001 and 1000 as a value for grams (1000 breaks the macro sum)', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { name: 'Fat powder', fatG: 1001 })).rejects.toThrow('Fat must be from 0 to 1000');
    await expect(create(sql, { name: 'Fat powder', fatG: 1000 })).rejects.toThrow('may not exceed');
    await expect(create(sql, { name: 'Oil', fatG: 100 })).resolves.toMatchObject({ fatG: 100 });
    sql.close();
  });

  it('refuses more than 2 decimals and accepts 2 decimals', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, proteinG: 1.005 })).rejects.toThrow('at most 2 decimals');
    await expect(create(sql, { ...valid, proteinG: 1.234 })).rejects.toThrow('at most 2 decimals');
    await expect(create(sql, { name: 'Two decimals', proteinG: 1.25 })).resolves.toMatchObject({ proteinG: 1.25 });
    await expect(create(sql, { name: 'Float', proteinG: 1.1 })).resolves.toMatchObject({ proteinG: 1.1 });
    sql.close();
  });

  it('refuses NaN and infinity', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, proteinG: Number.NaN })).rejects.toThrow('must be a finite number');
    await expect(create(sql, { ...valid, carbsG: Number.POSITIVE_INFINITY })).rejects.toThrow(
      'must be a finite number',
    );
    sql.close();
  });

  it('refuses a string where a number is expected', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, fibreG: '3' as unknown as number })).rejects.toThrow('must be a finite number');
    sql.close();
  });
});

describe('kcal bounds', () => {
  it('accepts 0 and 900, and refuses 901 and a negative value', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { name: 'Oil', kcal: 900 })).resolves.toMatchObject({ kcal: 900 });
    await expect(create(sql, { name: 'Zero', kcal: 0 })).resolves.toMatchObject({ kcal: 0 });
    await expect(create(sql, { name: 'Too much', kcal: 901 })).rejects.toThrow('from 0 to 900');
    await expect(create(sql, { name: 'Negative', kcal: -1 })).rejects.toThrow('from 0 to 900');
    sql.close();
  });

  it('refuses a fraction of a kcal', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, kcal: 63.5 })).rejects.toThrow('whole number');
    sql.close();
  });
});

describe('macro sum', () => {
  it('refuses protein + carbs + fat + fibre over 100 g per 100 g', async () => {
    const sql = await openDatabase();
    await expect(
      create(sql, { name: 'Too full', proteinG: 40, carbsG: 40, fatG: 15, fibreG: 6 }),
    ).rejects.toThrow('may not exceed 100 g per 100 g');
    sql.close();
  });

  it('accepts a sum of exactly 100 g, and a float sum that is 100 in hundredths', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { name: 'Exact', proteinG: 40, carbsG: 40, fatG: 15, fibreG: 5 })).resolves.toBeTruthy();
    await expect(create(sql, { name: 'Floats', proteinG: 33.33, carbsG: 33.33, fatG: 33.34 })).resolves.toBeTruthy();
    sql.close();
  });

  it('does not count kcal in the macro sum', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { name: 'Energy only', kcal: 900 })).resolves.toBeTruthy();
    sql.close();
  });
});

describe('barcodes', () => {
  it('stores a valid EAN-13 as 14 digits with a leading zero', async () => {
    const sql = await openDatabase();
    const created = await create(sql, { ...valid, barcode: '5449000000996' });
    expect(created.barcode).toBe('05449000000996');
    expect(created.barcode).toMatch(/^[0-9]{14}$/);
    sql.close();
  });

  it('stores a valid EAN-8 and a GTIN-14 unchanged apart from padding', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { name: 'Short', barcode: '96385074' })).resolves.toMatchObject({
      barcode: '00000096385074',
    });
    await expect(create(sql, { name: 'Long', barcode: '05449000000996' })).resolves.toMatchObject({
      barcode: '05449000000996',
    });
    sql.close();
  });

  it('refuses a restricted code (GTIN-13 prefix 20 to 29) and says why', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, barcode: '2000000000008' })).rejects.toThrow('restricted code');
    sql.close();
  });

  it('refuses a restricted UPC-A that starts with 2', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, barcode: '200000000004' })).rejects.toThrow('restricted code');
    sql.close();
  });

  it('refuses a code with an invalid check digit', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, barcode: '5449000000997' })).rejects.toThrow('not a valid');
    sql.close();
  });

  it('refuses a code of the wrong length and a code with letters', async () => {
    const sql = await openDatabase();
    await expect(create(sql, { ...valid, barcode: '12345' })).rejects.toThrow('not a valid');
    await expect(create(sql, { ...valid, barcode: '5449000000A96' })).rejects.toThrow('not a valid');
    await expect(create(sql, { ...valid, barcode: '' })).rejects.toThrow('not a valid');
    sql.close();
  });

  it('refuses a second custom food with the same barcode, even when the first is archived', async () => {
    const sql = await openDatabase();
    const first = await create(sql, { ...valid, barcode: '5449000000996' });
    await expect(create(sql, { name: 'Copy', barcode: '5449000000996' })).rejects.toThrow(
      'Another custom food already uses this barcode.',
    );
    await archiveCustomFood(sql, first.id, { now: LATER });
    await expect(create(sql, { name: 'Copy', barcode: '5449000000996' })).rejects.toThrow('already uses this barcode');
    sql.close();
  });

  it('allows many foods without a barcode', async () => {
    const sql = await openDatabase();
    await create(sql, { name: 'No code one' });
    await expect(create(sql, { name: 'No code two' })).resolves.toMatchObject({ barcode: null });
    sql.close();
  });

  it('the unique index refuses a duplicate even if the check in code were skipped', async () => {
    const sql = await openDatabase();
    await create(sql, { ...valid, barcode: '5449000000996' });
    await expect(
      sql.execute(
        "INSERT INTO custom_foods (id, name, barcode, archived, created_at, updated_at) VALUES ('cf-x', 'Dup', '05449000000996', 0, '2026', '2026')",
      ),
    ).rejects.toThrow(/UNIQUE constraint failed/);
    sql.close();
  });
});

describe('update', () => {
  it('changes only the fields given and leaves the others, the id and created_at', async () => {
    const sql = await openDatabase();
    const created = await create(sql);
    const updated = await updateCustomFood(sql, created.id, { kcal: 65, fibreG: 1.5 }, { now: LATER });
    expect(updated).toEqual({
      ...created,
      kcal: 65,
      fibreG: 1.5,
      updatedAt: LATER,
    });
    expect(await getCustomFood(sql, created.id)).toEqual(updated);
    sql.close();
  });

  it('can clear a nutrient to not given with null, and set a barcode', async () => {
    const sql = await openDatabase();
    const created = await create(sql);
    const updated = await updateCustomFood(sql, created.id, { carbsG: null, barcode: '5449000000996' }, { now: LATER });
    expect(updated).toMatchObject({ carbsG: null, barcode: '05449000000996', proteinG: 11 });
    sql.close();
  });

  it('refuses a bad value and writes nothing', async () => {
    const sql = await openDatabase();
    const created = await create(sql);
    await expect(updateCustomFood(sql, created.id, { name: 'Renamed', kcal: 901 }, { now: LATER })).rejects.toThrow(
      'from 0 to 900',
    );
    expect(await getCustomFood(sql, created.id)).toEqual(created);
    sql.close();
  });

  it('refuses a macro sum that the stored values push over 100, and writes nothing', async () => {
    const sql = await openDatabase();
    const created = await create(sql, { name: 'Mix', proteinG: 60, carbsG: 30 });
    await expect(updateCustomFood(sql, created.id, { fatG: 11 }, { now: LATER })).rejects.toThrow(
      'may not exceed 100 g per 100 g',
    );
    expect(await getCustomFood(sql, created.id)).toEqual(created);
    await expect(updateCustomFood(sql, created.id, { proteinG: 71 }, { now: LATER })).rejects.toThrow(
      'may not exceed',
    );
    sql.close();
  });

  it('refuses a restricted or taken barcode and keeps the old one', async () => {
    const sql = await openDatabase();
    const a = await create(sql, { ...valid, barcode: '5449000000996' });
    const b = await create(sql, { name: 'Other' });
    await expect(updateCustomFood(sql, b.id, { barcode: '5449000000996' })).rejects.toThrow('already uses');
    await expect(updateCustomFood(sql, b.id, { barcode: '200000000004' })).rejects.toThrow('restricted');
    expect((await getCustomFood(sql, b.id))?.barcode).toBeNull();
    // A food keeps its own barcode when it is updated with the same value.
    await expect(updateCustomFood(sql, a.id, { barcode: '5449000000996' }, { now: LATER })).resolves.toMatchObject({
      barcode: '05449000000996',
    });
    sql.close();
  });

  it('refuses an unknown id', async () => {
    const sql = await openDatabase();
    await expect(updateCustomFood(sql, 'cf-missing', { name: 'x' })).rejects.toThrow(CustomFoodNotFoundError);
    sql.close();
  });

  it('does not touch the archived flag', async () => {
    const sql = await openDatabase();
    const created = await create(sql);
    await archiveCustomFood(sql, created.id, { now: LATER });
    const updated = await updateCustomFood(sql, created.id, { name: 'Still archived' }, { now: LATER });
    expect(updated.archived).toBe(true);
    sql.close();
  });
});

describe('archive', () => {
  it('hides an archived food from the default list and shows it with includeArchived', async () => {
    const sql = await openDatabase();
    const kept = await create(sql, { name: 'Kept' });
    const hidden = await create(sql, { name: 'Hidden' });
    await archiveCustomFood(sql, hidden.id, { now: LATER });

    expect((await listCustomFoods(sql)).map((f) => f.id)).toEqual([kept.id]);
    expect((await listCustomFoods(sql, { includeArchived: false })).map((f) => f.id)).toEqual([kept.id]);
    const all = await listCustomFoods(sql, { includeArchived: true });
    expect(all.map((f) => f.id).sort()).toEqual([kept.id, hidden.id].sort());
    expect(all.find((f) => f.id === hidden.id)).toMatchObject({ archived: true, updatedAt: LATER });
    expect(await getCustomFood(sql, hidden.id)).toMatchObject({ archived: true });
    sql.close();
  });

  it('unarchive brings the food back to the default list', async () => {
    const sql = await openDatabase();
    const created = await create(sql, { name: 'Back' });
    await archiveCustomFood(sql, created.id, { now: LATER });
    const restored = await unarchiveCustomFood(sql, created.id, { now: LATER });
    expect(restored.archived).toBe(false);
    expect((await listCustomFoods(sql)).map((f) => f.id)).toEqual([created.id]);
    sql.close();
  });

  it('refuses an unknown id and keeps every row', async () => {
    const sql = await openDatabase();
    await create(sql);
    await expect(archiveCustomFood(sql, 'cf-missing')).rejects.toThrow(CustomFoodNotFoundError);
    expect((await sql.execute('SELECT count(*) AS n FROM custom_foods')).rows[0]?.n).toBe(1);
    sql.close();
  });

  it('lists foods by name, ignoring case', async () => {
    const sql = await openDatabase();
    await create(sql, { name: 'banana' });
    await create(sql, { name: 'Apple' });
    expect((await listCustomFoods(sql)).map((f) => f.name)).toEqual(['Apple', 'banana']);
    sql.close();
  });
});

describe('custom foods stay apart from the bundled databases', () => {
  it('never creates or changes rows of any other table', async () => {
    const sql = await openDatabase();
    const tables = (await sql.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).rows.map(
      (r) => r.name,
    );
    expect(tables).not.toContain('foods');
    const before = (await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n;
    await create(sql);
    expect((await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n).toBe(before);
    sql.close();
  });
});

describe('no hard delete', () => {
  it('exports no delete, remove, drop or purge function', () => {
    const destructive = /delete|remove|drop|purge|destroy|hard/i;
    expect(Object.keys(food).filter((name) => destructive.test(name))).toEqual([]);
  });
});
