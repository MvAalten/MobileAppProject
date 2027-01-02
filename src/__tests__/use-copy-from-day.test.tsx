import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getDatabase } from '@/db';
import { copySelectedEntries, readSourceDay } from '@/food/copy-from-day-view-model';
import { useCopyFromDay } from '@/hooks/use-copy-from-day';

jest.mock('@/db', () => ({ getDatabase: jest.fn() }));
jest.mock('@/platform', () => ({ deviceCrypto: { randomBytes: jest.fn() } }));
jest.mock('@/food/copy-from-day-view-model', () => ({
  ...jest.requireActual('@/food/copy-from-day-view-model'),
  readSourceDay: jest.fn(),
  copySelectedEntries: jest.fn(),
}));

const ROWS = [
  { id: 'fd-1', foodId: 'cf-1', foodSource: 'custom', foodName: 'Oats', grams: 50, portionLabel: null, kcal: 190, archived: false, missing: false, copyable: true, reason: null },
  { id: 'fd-2', foodId: 'cf-2', foodSource: 'custom', foodName: 'Old bar', grams: 40, portionLabel: null, kcal: null, archived: true, missing: false, copyable: false, reason: 'This food is archived, so it cannot be copied.' },
];

beforeEach(() => {
  jest.clearAllMocks();
  (getDatabase as jest.Mock).mockResolvedValue({ connection: { execute: jest.fn() } });
  (readSourceDay as jest.Mock).mockResolvedValue(ROWS);
  (copySelectedEntries as jest.Mock).mockResolvedValue(1);
});

describe('useCopyFromDay', () => {
  it('starts on the day before the shown day and checks only the copyable entries', async () => {
    const { result } = await renderHook(() => useCopyFromDay('2026-03-02'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.sourceDay).toBe('2026-03-01');
    expect(readSourceDay).toHaveBeenCalledWith(expect.anything(), '2026-03-01');
    expect([...result.current.selected]).toEqual(['fd-1']);
    expect(result.current.entries).toHaveLength(2);
  });

  it('moves the source day earlier and later and re-reads it', async () => {
    const { result } = await renderHook(() => useCopyFromDay('2026-03-02'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      result.current.earlierDay();
    });
    await waitFor(() => expect(readSourceDay).toHaveBeenLastCalledWith(expect.anything(), '2026-02-28'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      result.current.laterDay();
    });
    await waitFor(() => expect(result.current.sourceDay).toBe('2026-03-01'));
  });

  it('copies the checked ids into the shown day and returns the count the write reported', async () => {
    const { result } = await renderHook(() => useCopyFromDay('2026-03-02'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    let written: number | null = null;
    await act(async () => {
      written = await result.current.copy();
    });
    expect(written).toBe(1);
    expect(copySelectedEntries).toHaveBeenCalledWith(
      expect.anything(),
      {
        fromDay: '2026-03-01',
        toDay: '2026-03-02',
        entryIds: ['fd-1'],
        seen: [expect.objectContaining({ id: 'fd-1' })],
      },
      expect.anything(),
    );
    expect(result.current.copied).toBe(1);
    expect(result.current.error).toBeNull();
  });

  it('appends once when copy is tapped twice at the same time', async () => {
    let release: (value: number) => void = () => {};
    (copySelectedEntries as jest.Mock).mockImplementationOnce(
      () => new Promise<number>((resolve) => (release = resolve)),
    );
    const { result } = await renderHook(() => useCopyFromDay('2026-03-02'));
    await waitFor(() => expect(result.current.ready).toBe(true));

    let first: Promise<number | null> = Promise.resolve(null);
    let second: number | null = 99;
    await act(async () => {
      first = result.current.copy();
      second = await result.current.copy();
    });
    expect(second).toBeNull();
    await act(async () => {
      release(1);
      await first;
    });
    expect(copySelectedEntries).toHaveBeenCalledTimes(1);
  });

  it('shows a refused copy as an error and never as success', async () => {
    (copySelectedEntries as jest.Mock).mockRejectedValueOnce(new Error('"Old bar" is archived, so it cannot be copied.'));
    const { result } = await renderHook(() => useCopyFromDay('2026-03-02'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    let written: number | null = 5;
    await act(async () => {
      written = await result.current.copy();
    });
    expect(written).toBeNull();
    expect(result.current.copied).toBeNull();
    expect(result.current.error).toMatch(/Old bar/);
  });

  it('refuses to copy a day onto itself', async () => {
    const { result } = await renderHook(() => useCopyFromDay('2026-03-02'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      result.current.laterDay();
    });
    await waitFor(() => expect(result.current.sourceDay).toBe('2026-03-02'));
    expect(result.current.dayProblem).toMatch(/different day/);
    let written: number | null = 5;
    await act(async () => {
      written = await result.current.copy();
    });
    expect(written).toBeNull();
    expect(copySelectedEntries).not.toHaveBeenCalled();
  });
});
