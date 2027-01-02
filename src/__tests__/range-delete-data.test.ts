import { MIGRATIONS } from '@/db/migrations';
import { EXERCISE_SEED } from '@/exercises/seed';
import { insertEntry } from '@/food/diary';
import { countRange, deleteRange, snapshotRange, type RangePreviewSnapshot } from '@/range-delete/delete';
import { emptyCounts, RangeDeleteInputError, type RangeKinds } from '@/range-delete/rules';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free range-delete module');
});

// migrate.ts imports the real native module for its default file functions; not used here.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const EX = EXERCISE_SEED.exercises.map((e) => e.id);
const ALL = { workouts: true, diary: true } as const;

// Local timestamps built from parts, so the day of each row is the same in every time zone.
const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

async function openApp(): Promise<MemorySql> {
  const sql = openMemorySql();
  for (const migration of MIGRATIONS) {
    await sql.transaction(async (tx) => {
      await migration.up(tx);
      await tx.execute(`PRAGMA user_version = ${migration.version}`);
    });
  }
  return sql;
}

/** One workout with `entries` exercise entries; the sets all go on the first entry. */
async function addWorkout(
  sql: MemorySql,
  id: string,
  startedAt: string,
  finishedAt: string | null,
  sets: number,
  entries = 1,
): Promise<void> {
  await sql.execute('INSERT INTO workouts (id, started_at, finished_at, note, created_at) VALUES (?, ?, ?, NULL, ?)', [
    id,
    startedAt,
    finishedAt,
    startedAt,
  ]);
  for (let e = 0; e < entries; e++) {
    const entryId = `${id}-e${e}`;
    await sql.execute(
      'INSERT INTO workout_exercises (id, workout_id, position, exercise_id, created_at) VALUES (?, ?, ?, ?, ?)',
      [entryId, id, e, EX[e % EX.length], startedAt],
    );
  }
  for (let s = 0; s < sets; s++) {
    await sql.execute(
      `INSERT INTO workout_sets (id, workout_exercise_id, position, set_type, reps, weight_kg, entered_weight, entered_unit,
                                 duration_seconds, completed_at, created_at)
       VALUES (?, ?, ?, 'bodyweight', 5, NULL, NULL, NULL, NULL, ?, ?)`,
      [`${id}-s${s}`, `${id}-e0`, s, startedAt, startedAt],
    );
  }
}

async function addDiary(sql: MemorySql, id: string, day: string, foodId = 'custom-food-1'): Promise<void> {
  await insertEntry(sql, {
    id,
    day,
    foodId,
    source: 'custom',
    grams: 100,
    portionLabel: null,
    createdAt: `${day}T12:00:00.000Z`,
  });
}

/** Every row of the tables a range delete can touch, sorted, to show what changed. */
async function snapshot(sql: MemorySql) {
  const tables = ['workouts', 'workout_exercises', 'workout_sets', 'food_diary_entries', 'exercises'];
  const out: Record<string, unknown[]> = {};
  for (const table of tables) out[table] = (await sql.execute(`SELECT * FROM ${table} ORDER BY rowid`)).rows;
  return out;
}

async function ids(sql: MemorySql, table: string): Promise<string[]> {
  return (await sql.execute(`SELECT id FROM ${table} ORDER BY id`)).rows.map((r) => String(r.id));
}

/**
 * Fixture for the range 2026-01-01 to 2026-01-31:
 * - W1 finished 2026-01-01 00:00 (first minute, in), 2 entries, 3 sets
 * - W2 finished 2026-01-31 23:59 (last minute, in), 1 entry, 1 set
 * - W3 finished 2025-12-31 23:59 (out, day before)
 * - W4 finished 2026-02-01 00:00 (out, day after)
 * - W5 open, started 2026-01-15 (in range but kept)
 * Diary: 2026-01-01 and 2026-01-31 (in), 2026-01-15 twice (in), 2025-12-31 and 2026-02-01 (out).
 */
async function fixture(sql: MemorySql) {
  await addWorkout(sql, 'W1', local(2026, 1, 1, 0, 0), local(2026, 1, 1, 1, 0), 3, 2);
  await addWorkout(sql, 'W2', local(2026, 1, 31, 23, 59), local(2026, 2, 1, 0, 10), 1, 1);
  await addWorkout(sql, 'W3', local(2025, 12, 31, 23, 59), local(2026, 1, 1, 0, 30), 2, 1);
  await addWorkout(sql, 'W4', local(2026, 2, 1, 0, 0), local(2026, 2, 1, 0, 30), 2, 1);
  await addWorkout(sql, 'W5', local(2026, 1, 15, 9, 0), null, 2, 1);
  await addDiary(sql, 'D1', '2026-01-01');
  await addDiary(sql, 'D2', '2026-01-31');
  await addDiary(sql, 'D3', '2026-01-15');
  await addDiary(sql, 'D4', '2026-01-15');
  await addDiary(sql, 'D5', '2025-12-31');
  await addDiary(sql, 'D6', '2026-02-01');
}

const RANGE = { from: '2026-01-01', to: '2026-01-31' };

/** The options for a confirmed delete, with the preview of the same range as it is right now. */
async function confirmed(sql: MemorySql, from: string, to: string, kinds: RangeKinds) {
  return { confirm: true, expected: await snapshotRange(sql, from, to, kinds) };
}

/** A preview object for a range that was never previewed (no rows, no counts). Used only to test refusals. */
function noPreview(from: string, to: string, kinds: RangeKinds): RangePreviewSnapshot {
  return {
    from,
    to,
    kinds,
    counts: emptyCounts(),
    ids: { workouts: [], exerciseEntries: [], sets: [], diaryEntries: [], openWorkoutsKept: [] },
  };
}

/** Every `workouts`, `workout_exercises`, `workout_sets` and `food_diary_entries` id, as one sorted list. */
async function allIds(sql: MemorySql): Promise<string[]> {
  const out: string[] = [];
  for (const table of ['workouts', 'workout_exercises', 'workout_sets', 'food_diary_entries']) {
    out.push(...(await ids(sql, table)).map((id) => `${table}:${id}`));
  }
  return out.sort();
}

describe('countRange', () => {
  it('counts finished workouts, their entries and sets, open workouts kept, and diary entries in the range', async () => {
    const sql = await openApp();
    await fixture(sql);
    const counts = await countRange(sql, RANGE.from, RANGE.to, ALL);
    expect(counts).toEqual({
      workouts: 2,
      exerciseEntries: 3,
      sets: 4,
      diaryEntries: 4,
      openWorkoutsKept: 1,
    });
    sql.close();
  });

  it('counts only the kinds chosen, and reads nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    const before = await snapshot(sql);
    expect(await countRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false })).toMatchObject({
      workouts: 2,
      diaryEntries: 0,
    });
    expect(await countRange(sql, RANGE.from, RANGE.to, { workouts: false, diary: true })).toMatchObject({
      workouts: 0,
      openWorkoutsKept: 0,
      diaryEntries: 4,
    });
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses a range that breaks a rule, with the rule as the message', async () => {
    const sql = await openApp();
    await expect(countRange(sql, '2026-02-31', '2026-03-01', ALL)).rejects.toThrow(RangeDeleteInputError);
    await expect(countRange(sql, RANGE.from, RANGE.to, { workouts: false, diary: false })).rejects.toThrow(
      'Choose workouts, food diary entries, or both.',
    );
    sql.close();
  });
});

describe('deleteRange: confirmation', () => {
  it.each([
    ['no options object', undefined],
    ['confirm missing', {}],
    ['confirm false', { confirm: false }],
    ['confirm the string "true"', { confirm: 'true' }],
    ['confirm 1', { confirm: 1 }],
  ])('refuses with %s and changes nothing', async (_label, options) => {
    const sql = await openApp();
    await fixture(sql);
    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, RANGE.from, RANGE.to, ALL, options as unknown as Parameters<typeof deleteRange>[4]),
    ).rejects.toThrow('Deleting a date range must be confirmed (confirm: true).');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses a bad range with nothing changed', async () => {
    const sql = await openApp();
    await fixture(sql);
    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, '2026-01-31', '2026-01-01', ALL, { confirm: true, expected: noPreview('2026-01-31', '2026-01-01', ALL) }),
    ).rejects.toThrow('From must be the same day or before To.');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });
});

describe('deleteRange: what goes', () => {
  it('deletes the finished workouts in the range with their entries and sets, and the diary entries in the range', async () => {
    const sql = await openApp();
    await fixture(sql);
    const result = await deleteRange(sql, RANGE.from, RANGE.to, ALL, await confirmed(sql, RANGE.from, RANGE.to, ALL));
    expect(result).toEqual({ workouts: 2, exerciseEntries: 3, sets: 4, diaryEntries: 4, openWorkoutsKept: 1 });

    expect(await ids(sql, 'workouts')).toEqual(['W3', 'W4', 'W5']);
    expect(await ids(sql, 'food_diary_entries')).toEqual(['D5', 'D6']);
    expect((await sql.execute('SELECT id FROM workout_exercises WHERE workout_id IN (?, ?)', ['W1', 'W2'])).rows).toEqual([]);
    expect((await sql.execute("SELECT id FROM workout_sets WHERE id LIKE 'W1-%' OR id LIKE 'W2-%'")).rows).toEqual([]);
    // W3, W4 and the open W5 keep their sets: 2 + 2 + 2.
    expect((await sql.execute('SELECT count(*) AS n FROM workout_sets')).rows[0]!.n).toBe(6);
    sql.close();
  });

  it('keeps the open workout even when it is in the range', async () => {
    const sql = await openApp();
    await fixture(sql);
    await deleteRange(sql, RANGE.from, RANGE.to, ALL, await confirmed(sql, RANGE.from, RANGE.to, ALL));
    expect(await ids(sql, 'workouts')).toContain('W5');
    sql.close();
  });

  it('deletes only workouts when only workouts are chosen, and leaves the diary alone', async () => {
    const sql = await openApp();
    await fixture(sql);
    const result = await deleteRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false }, await confirmed(sql, RANGE.from, RANGE.to, { workouts: true, diary: false }));
    expect(result.diaryEntries).toBe(0);
    expect(await ids(sql, 'workouts')).toEqual(['W3', 'W4', 'W5']);
    expect((await sql.execute('SELECT count(*) AS n FROM food_diary_entries')).rows[0]!.n).toBe(6);
    sql.close();
  });

  it('deletes only diary entries when only the diary is chosen, and leaves workouts alone', async () => {
    const sql = await openApp();
    await fixture(sql);
    const result = await deleteRange(sql, RANGE.from, RANGE.to, { workouts: false, diary: true }, await confirmed(sql, RANGE.from, RANGE.to, { workouts: false, diary: true }));
    expect(result).toEqual({ workouts: 0, exerciseEntries: 0, sets: 0, diaryEntries: 4, openWorkoutsKept: 0 });
    expect(await ids(sql, 'workouts')).toEqual(['W1', 'W2', 'W3', 'W4', 'W5']);
    expect(await ids(sql, 'food_diary_entries')).toEqual(['D5', 'D6']);
    sql.close();
  });

  it('includes a workout on the last minute of the to day and excludes the first minute after it', async () => {
    const sql = await openApp();
    await fixture(sql);
    await deleteRange(sql, '2026-01-31', '2026-01-31', { workouts: true, diary: false }, await confirmed(sql, '2026-01-31', '2026-01-31', { workouts: true, diary: false }));
    expect(await ids(sql, 'workouts')).toEqual(['W1', 'W3', 'W4', 'W5']);
    sql.close();
  });

  it('deletes a diary entry of an archived (or missing) food exactly as the single delete does', async () => {
    const sql = await openApp();
    // 'custom-food-missing' has no row in custom_foods: the single delete does not check the food either.
    await addDiary(sql, 'DX', '2026-01-10', 'custom-food-missing');
    const result = await deleteRange(sql, RANGE.from, RANGE.to, { workouts: false, diary: true }, await confirmed(sql, RANGE.from, RANGE.to, { workouts: false, diary: true }));
    expect(result.diaryEntries).toBe(1);
    expect(await ids(sql, 'food_diary_entries')).toEqual([]);
    sql.close();
  });

  it('deletes across more rows than one chunk', async () => {
    const sql = await openApp();
    for (let i = 0; i < 450; i++) {
      const day = new Date(2026, 0, 1 + (i % 31), 10, i % 60).toISOString();
      await addWorkout(sql, `C${String(i).padStart(3, '0')}`, day, day, 1, 1);
    }
    const counts = await countRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false });
    expect(counts.workouts).toBe(450);
    const result = await deleteRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false }, await confirmed(sql, RANGE.from, RANGE.to, { workouts: true, diary: false }));
    expect(result).toMatchObject({ workouts: 450, exerciseEntries: 450, sets: 450 });
    expect(await ids(sql, 'workouts')).toEqual([]);
    expect((await sql.execute('SELECT count(*) AS n FROM workout_sets')).rows[0]!.n).toBe(0);
    sql.close();
  });
});

describe('deleteRange: one transaction', () => {
  it('rolls back the workouts when a later step fails, so nothing is half deleted', async () => {
    const sql = await openApp();
    await fixture(sql);
    // Make the diary step fail after the workouts were already deleted in the same transaction.
    await sql.execute(
      "CREATE TRIGGER refuse_diary_delete BEFORE DELETE ON food_diary_entries BEGIN SELECT RAISE(ABORT, 'blocked'); END",
    );
    const before = await snapshot(sql);
    await expect(deleteRange(sql, RANGE.from, RANGE.to, ALL, await confirmed(sql, RANGE.from, RANGE.to, ALL))).rejects.toThrow('blocked');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });
});

describe('deleteRange: the counts the user saw', () => {
  it('deletes when the recount equals the previewed counts', async () => {
    const sql = await openApp();
    await fixture(sql);
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, ALL);
    const result = await deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true, expected: preview });
    expect(result).toEqual(preview.counts);
    expect(await ids(sql, 'food_diary_entries')).toEqual(['D5', 'D6']);
    sql.close();
  });

  it('refuses when a workout was finished after the preview, and deletes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, ALL);
    // W5 is the open workout in the range: finishing it changes the counts (it is no longer kept).
    await sql.execute('UPDATE workouts SET finished_at = ? WHERE id = ?', [local(2026, 1, 15, 10, 0), 'W5']);
    const before = await snapshot(sql);
    await expect(deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true, expected: preview })).rejects.toThrow(
      'The data changed since the preview, so nothing was deleted. Preview the range again.',
    );
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses when a diary entry was added to the range after the preview, and deletes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, ALL);
    await addDiary(sql, 'D7', '2026-01-20');
    const before = await snapshot(sql);
    await expect(deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true, expected: preview })).rejects.toThrow(
      'The data changed since the preview',
    );
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses when the counts are not given at all', async () => {
    const sql = await openApp();
    await fixture(sql);
    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true } as unknown as { confirm: boolean; expected: never }),
    ).rejects.toThrow('needs the counts from the preview');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });
});

describe('deleteRange: the span limit in the data path', () => {
  it('refuses a range longer than one year, and changes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    const before = await snapshot(sql);
    // 2026-01-01 to 2027-01-02 is 366 days apart: one more than the limit.
    await expect(
      deleteRange(sql, '2026-01-01', '2027-01-02', ALL, { confirm: true, expected: noPreview('2026-01-01', '2027-01-02', ALL) }),
    ).rejects.toThrow(RangeDeleteInputError);
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('accepts a range exactly at the limit (365 days apart)', async () => {
    const sql = await openApp();
    await fixture(sql);
    const expected = await snapshotRange(sql, '2026-01-01', '2027-01-01', ALL);
    await expect(
      deleteRange(sql, '2026-01-01', '2027-01-01', ALL, { confirm: true, expected }),
    ).resolves.toBeDefined();
    sql.close();
  });
});

describe('deleteRange: the rows the user saw, not only the counts', () => {
  /** Two one-entry, one-set workouts: A in the range, B outside it. Both have the same shape. */
  async function twinWorkouts(sql: MemorySql) {
    await addWorkout(sql, 'A', local(2026, 1, 10, 9, 0), local(2026, 1, 10, 10, 0), 1, 1);
    await addWorkout(sql, 'B', local(2026, 2, 10, 9, 0), local(2026, 2, 10, 10, 0), 1, 1);
  }

  it('refuses when the counts match but a different workout is in the range, and deletes nothing', async () => {
    const sql = await openApp();
    await twinWorkouts(sql);
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false });
    expect(preview.counts).toMatchObject({ workouts: 1, exerciseEntries: 1, sets: 1 });
    expect(preview.ids.workouts).toEqual(['A']);

    // B moves into the range and A moves out: one in, one out, the same counts.
    await sql.execute('UPDATE workouts SET started_at = ?, finished_at = ? WHERE id = ?', [local(2026, 1, 20, 9, 0), local(2026, 1, 20, 10, 0), 'B']);
    await sql.execute('UPDATE workouts SET started_at = ?, finished_at = ? WHERE id = ?', [local(2026, 2, 20, 9, 0), local(2026, 2, 20, 10, 0), 'A']);
    expect(await countRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false })).toEqual(preview.counts);

    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false }, { confirm: true, expected: preview }),
    ).rejects.toThrow('The data changed since the preview, so nothing was deleted. Preview the range again.');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses when a diary row swaps its day with another row, keeping the count, and deletes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    const kinds = { workouts: false, diary: true } as const;
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, kinds);
    expect(preview.counts.diaryEntries).toBe(4);

    // D1 (in) moves to 2025-12-30 (out); D5 (out) moves to 2026-01-02 (in). Still four in the range.
    await sql.execute('UPDATE food_diary_entries SET day = ? WHERE id = ?', ['2025-12-30', 'D1']);
    await sql.execute('UPDATE food_diary_entries SET day = ? WHERE id = ?', ['2026-01-02', 'D5']);
    expect((await countRange(sql, RANGE.from, RANGE.to, kinds)).diaryEntries).toBe(4);

    const before = await snapshot(sql);
    await expect(deleteRange(sql, RANGE.from, RANGE.to, kinds, { confirm: true, expected: preview })).rejects.toThrow(
      'The data changed since the preview',
    );
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses an expected preview for a different range, even when its counts would match, and deletes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    // February holds W4 (1 entry, 2 sets) and D6 in the fixture; January holds other rows. Use January's
    // preview against February's dates: the counts differ here, but the range check must refuse first.
    const januaryPreview = await snapshotRange(sql, RANGE.from, RANGE.to, ALL);
    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, '2026-02-01', '2026-02-28', ALL, { confirm: true, expected: januaryPreview }),
    ).rejects.toThrow('The preview is for a different range or different kinds');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses an expected preview for a range with the same counts (an empty range), and deletes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    // 2024 has no rows: its preview is all zeros. Passing it with January's dates must still be refused.
    const emptyPreview = await snapshotRange(sql, '2024-01-01', '2024-01-31', ALL);
    expect(emptyPreview.counts).toEqual(emptyCounts());
    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true, expected: emptyPreview }),
    ).rejects.toThrow('The preview is for a different range or different kinds');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('refuses an expected preview made for other kinds, and deletes nothing', async () => {
    const sql = await openApp();
    await fixture(sql);
    const workoutsOnly = await snapshotRange(sql, RANGE.from, RANGE.to, { workouts: true, diary: false });
    const before = await snapshot(sql);
    await expect(
      deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true, expected: workoutsOnly }),
    ).rejects.toThrow('The preview is for a different range or different kinds');
    expect(await snapshot(sql)).toEqual(before);
    sql.close();
  });

  it('deletes exactly the previewed rows when nothing changed', async () => {
    const sql = await openApp();
    await fixture(sql);
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, ALL);
    const beforeIds = await allIds(sql);
    const result = await deleteRange(sql, RANGE.from, RANGE.to, ALL, { confirm: true, expected: preview });
    expect(result).toEqual(preview.counts);

    const afterIds = await allIds(sql);
    const deletedIds = beforeIds.filter((id) => !afterIds.includes(id));
    const expectedDeleted = [
      ...preview.ids.sets.map((id) => `workout_sets:${id}`),
      ...preview.ids.exerciseEntries.map((id) => `workout_exercises:${id}`),
      ...preview.ids.workouts.map((id) => `workouts:${id}`),
      ...preview.ids.diaryEntries.map((id) => `food_diary_entries:${id}`),
    ].sort();
    expect(deletedIds).toEqual(expectedDeleted);
    sql.close();
  });

  it('recounts inside the transaction: every read happens after BEGIN and before the first DELETE', async () => {
    const sql = await openApp();
    await fixture(sql);
    const preview = await snapshotRange(sql, RANGE.from, RANGE.to, ALL);

    const log: string[] = [];
    // A spy connection: the outer connection is never used, and each statement inside the transaction is logged.
    const spy = {
      execute: (text: string, params?: (string | number | null)[]) => {
        log.push(`OUTSIDE ${text.trim().split(/\s+/)[0]}`);
        return sql.execute(text, params);
      },
      transaction: (fn: (tx: MemorySql) => Promise<void>) =>
        sql.transaction(async (tx) => {
          log.push('BEGIN');
          await fn({
            ...tx,
            execute: (text, params) => {
              log.push(text.trim().split(/\s+/)[0]!);
              return tx.execute(text, params);
            },
          } as MemorySql);
        }),
    };

    await deleteRange(spy, RANGE.from, RANGE.to, ALL, { confirm: true, expected: preview });

    expect(log.some((entry) => entry.startsWith('OUTSIDE'))).toBe(false);
    expect(log[0]).toBe('BEGIN');
    const firstDelete = log.indexOf('DELETE');
    expect(firstDelete).toBeGreaterThan(0);
    const recountBeforeDelete = log.slice(0, firstDelete).filter((entry) => entry === 'SELECT');
    expect(recountBeforeDelete.length).toBeGreaterThan(0);
    expect(log.slice(firstDelete).every((entry) => entry === 'DELETE')).toBe(true);
    sql.close();
  });
});
