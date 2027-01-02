import { act, renderHook, waitFor } from '@testing-library/react-native';

import { MIGRATIONS } from '@/db/migrations';
import { insertEntry } from '@/food/diary';
import { useRangeDelete } from '@/hooks/use-range-delete';
import { deleteRange, snapshotRange } from '@/range-delete/delete';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// The hook runs on the app connection: an in-memory SQLite with the real migrations. The real data
// functions run; they are wrapped so a test can count calls and hold a preview in flight.
let connection: MemorySql;
jest.mock('@/db', () => ({
  isDatabaseAvailable: true,
  getDatabase: jest.fn(async () => ({ connection: (global as { __rangeHookSql?: unknown }).__rangeHookSql })),
}));
jest.mock('@/range-delete/delete', () => {
  const actual = jest.requireActual('@/range-delete/delete');
  return { ...actual, snapshotRange: jest.fn(actual.snapshotRange), deleteRange: jest.fn(actual.deleteRange) };
});

const actual = jest.requireActual<typeof import('@/range-delete/delete')>('@/range-delete/delete');
const ALL = { workouts: true, diary: true } as const;
const PHRASE = 'DELETE IN RANGE';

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

async function diaryIds(): Promise<string[]> {
  return (await connection.execute('SELECT id FROM food_diary_entries ORDER BY id')).rows.map((r) => String(r.id));
}

async function addDiary(id: string, day: string): Promise<void> {
  await insertEntry(connection, {
    id,
    day,
    foodId: 'gone',
    source: 'custom',
    grams: 50,
    portionLabel: null,
    createdAt: `${day}T12:00:00.000Z`,
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  connection = await openApp();
  (global as { __rangeHookSql?: unknown }).__rangeHookSql = connection;
  await addDiary('D1', '2026-01-10');
  await addDiary('D2', '2026-03-10');
});

afterEach(() => {
  connection.close();
  delete (global as { __rangeHookSql?: unknown }).__rangeHookSql;
});

describe('useRangeDelete: single-flight delete', () => {
  it('runs the data delete once when delete is pressed twice before the first finishes', async () => {
    const { result } = await renderHook(() => useRangeDelete());
    await act(async () => {
      await result.current.previewRange('2026-01-01', '2026-01-31', ALL);
    });
    expect(result.current.preview).not.toBeNull();

    await act(async () => {
      await Promise.all([result.current.deletePreviewed(PHRASE), result.current.deletePreviewed(PHRASE)]);
    });
    expect(deleteRange).toHaveBeenCalledTimes(1);
    expect(await diaryIds()).toEqual(['D2']);
  });
});

describe('useRangeDelete: phrase enforced in the hook', () => {
  it('does nothing when the typed phrase is wrong, even if the UI would have allowed it', async () => {
    const { result } = await renderHook(() => useRangeDelete());
    await act(async () => {
      await result.current.previewRange('2026-01-01', '2026-01-31', ALL);
    });

    let outcome: boolean | undefined;
    await act(async () => {
      outcome = await result.current.deletePreviewed('delete in range');
    });
    expect(outcome).toBe(false);
    expect(deleteRange).not.toHaveBeenCalled();
    expect(await diaryIds()).toEqual(['D1', 'D2']);
    expect(result.current.error).toBe(`Type ${PHRASE} exactly as shown. Nothing was deleted.`);
  });
});

describe('useRangeDelete: stale preview guard', () => {
  it('applies the preview when nothing changed while it was counting', async () => {
    const { result } = await renderHook(() => useRangeDelete());
    await act(async () => {
      await result.current.previewRange('2026-01-01', '2026-01-31', ALL);
    });
    expect(result.current.preview?.counts.diaryEntries).toBe(1);
  });

  it('discards a preview that finishes after the fields changed, so the old count never reappears', async () => {
    const { result } = await renderHook(() => useRangeDelete());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    (snapshotRange as jest.Mock).mockImplementationOnce(async (sql, from, to, kinds) => {
      await gate;
      return actual.snapshotRange(sql, from, to, kinds);
    });

    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.previewRange('2026-01-01', '2026-01-31', ALL);
    });
    await act(async () => {
      result.current.clear();
    });
    await act(async () => {
      release();
      await pending;
    });

    expect(result.current.preview).toBeNull();
  });
});

describe('useRangeDelete: counts bound to the preview', () => {
  it('refuses a confirmed delete when a diary row was added after the preview, and deletes nothing', async () => {
    const { result } = await renderHook(() => useRangeDelete());
    await act(async () => {
      await result.current.previewRange('2026-01-01', '2026-01-31', ALL);
    });
    await addDiary('D3', '2026-01-20');

    let outcome: boolean | undefined;
    await act(async () => {
      outcome = await result.current.deletePreviewed(PHRASE);
    });
    expect(outcome).toBe(false);
    expect(result.current.error).toBe(
      'The data changed since the preview, so nothing was deleted. Preview the range again.',
    );
    expect(result.current.preview).toBeNull();
    expect(await diaryIds()).toEqual(['D1', 'D2', 'D3']);
  });

  it('deletes the previewed range when the data has not changed', async () => {
    const { result } = await renderHook(() => useRangeDelete());
    await act(async () => {
      await result.current.previewRange('2026-01-01', '2026-01-31', ALL);
    });
    await act(async () => {
      await result.current.deletePreviewed(PHRASE);
    });
    await waitFor(() => expect(result.current.result).toBe('Deleted 1 food diary entry from 2026-01-01 to 2026-01-31.'));
    expect(await diaryIds()).toEqual(['D2']);
  });
});
