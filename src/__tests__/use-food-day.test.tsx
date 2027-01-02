import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getDatabase } from '@/db';
import { listCustomFoods } from '@/food/custom-foods';
import { dayStatus, deleteEntry, listDay, logFood, setKcalGoal } from '@/food/diary';
import { useFoodDay } from '@/hooks/use-food-day';

jest.mock('@/db', () => ({ getDatabase: jest.fn() }));
jest.mock('@/platform', () => ({ deviceCrypto: { randomBytes: jest.fn() } }));
jest.mock('@/food/custom-foods', () => ({ listCustomFoods: jest.fn() }));
jest.mock('@/food/diary', () => ({
  ...jest.requireActual('@/food/diary'),
  listDay: jest.fn(),
  dayStatus: jest.fn(),
  logFood: jest.fn(),
  deleteEntry: jest.fn(),
  setKcalGoal: jest.fn(),
}));

const VIEW = {
  day: '2026-01-05',
  entries: [],
  totals: {
    kcal: { total: 0, entriesWithValue: 0 },
    proteinG: { total: 0, entriesWithValue: 0 },
    carbsG: { total: 0, entriesWithValue: 0 },
    fatG: { total: 0, entriesWithValue: 0 },
    fibreG: { total: 0, entriesWithValue: 0 },
  },
};
const STATUS = { totalKcal: 0, goalKcal: null, differenceKcal: null };

beforeEach(() => {
  jest.clearAllMocks();
  (getDatabase as jest.Mock).mockResolvedValue({ connection: { execute: jest.fn() } });
  (listDay as jest.Mock).mockResolvedValue(VIEW);
  (dayStatus as jest.Mock).mockResolvedValue(STATUS);
  (listCustomFoods as jest.Mock).mockResolvedValue([{ id: 'cf-1', name: 'Oats' }]);
  (logFood as jest.Mock).mockResolvedValue('fd-1');
  (deleteEntry as jest.Mock).mockResolvedValue(undefined);
  (setKcalGoal as jest.Mock).mockResolvedValue(undefined);
});

describe('useFoodDay', () => {
  it('loads today with its entries, status and active foods', async () => {
    const { result } = await renderHook(() => useFoodDay());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.view).toEqual(VIEW);
    expect(result.current.foods).toEqual([{ id: 'cf-1', name: 'Oats' }]);
    expect(result.current.error).toBeNull();
  });

  it('shows a read failure as an error', async () => {
    (listDay as jest.Mock).mockRejectedValueOnce(new Error('disk gone'));
    const { result } = await renderHook(() => useFoodDay());
    await waitFor(() => expect(result.current.error).toBe('disk gone'));
  });

  it('reports an add as success only when the write was saved', async () => {
    const { result } = await renderHook(() => useFoodDay());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let ok = false;
    await act(async () => {
      ok = await result.current.addEntry('cf-1', 150);
    });
    expect(ok).toBe(true);
    expect(logFood).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ foodId: 'cf-1', grams: 150 }),
      expect.anything(),
    );
  });

  it('shows the error and returns false when a write fails, never a success', async () => {
    (logFood as jest.Mock).mockRejectedValueOnce(new Error('"Oats" is archived'));
    const { result } = await renderHook(() => useFoodDay());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let ok = true;
    await act(async () => {
      ok = await result.current.addEntry('cf-1', 150);
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe('"Oats" is archived');
  });

  it('sets and clears the goal through the diary', async () => {
    const { result } = await renderHook(() => useFoodDay());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.setGoal(2000);
    });
    expect(setKcalGoal).toHaveBeenLastCalledWith(expect.anything(), 2000);
    await act(async () => {
      await result.current.clearGoal();
    });
    expect(setKcalGoal).toHaveBeenLastCalledWith(expect.anything(), null);
  });

  it('deletes one entry through the diary', async () => {
    const { result } = await renderHook(() => useFoodDay());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.removeEntry('fd-1');
    });
    expect(deleteEntry).toHaveBeenCalledWith(expect.anything(), 'fd-1');
  });
});
