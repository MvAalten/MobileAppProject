import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getDatabase } from '@/db';
import { archiveCustomFood, createCustomFood, listCustomFoods, updateCustomFood } from '@/food/custom-foods';
import { useCustomFoods } from '@/hooks/use-custom-foods';

jest.mock('@/db', () => ({ getDatabase: jest.fn() }));
jest.mock('@/platform', () => ({ deviceCrypto: { randomBytes: jest.fn() } }));
jest.mock('@/food/custom-foods', () => ({
  ...jest.requireActual('@/food/custom-foods'),
  listCustomFoods: jest.fn(),
  createCustomFood: jest.fn(),
  updateCustomFood: jest.fn(),
  archiveCustomFood: jest.fn(),
  unarchiveCustomFood: jest.fn(),
}));

const OATS = {
  id: 'cf-1',
  name: 'Oats',
  barcode: null,
  kcal: 370,
  proteinG: null,
  carbsG: null,
  fatG: null,
  fibreG: null,
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const INPUT = {
  name: 'Oats',
  barcode: null,
  kcal: 370,
  proteinG: null,
  carbsG: null,
  fatG: null,
  fibreG: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  (getDatabase as jest.Mock).mockResolvedValue({ connection: { execute: jest.fn() } });
  (listCustomFoods as jest.Mock).mockResolvedValue([OATS]);
  (createCustomFood as jest.Mock).mockResolvedValue(OATS);
  (updateCustomFood as jest.Mock).mockResolvedValue(OATS);
  (archiveCustomFood as jest.Mock).mockResolvedValue({ ...OATS, archived: true });
});

describe('useCustomFoods', () => {
  it('loads every food, archived ones included', async () => {
    const { result } = await renderHook(() => useCustomFoods());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(listCustomFoods).toHaveBeenCalledWith(expect.anything(), { includeArchived: true });
    expect(result.current.foods).toEqual([OATS]);
    expect(result.current.error).toBeNull();
  });

  it('reports a refused create as an error and returns null, never a success', async () => {
    (createCustomFood as jest.Mock).mockRejectedValueOnce(new Error('Another custom food already uses this barcode.'));
    const { result } = await renderHook(() => useCustomFoods());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let created: unknown = 'unset';
    await act(async () => {
      created = await result.current.create(INPUT);
    });
    expect(created).toBeNull();
    expect(result.current.error).toBe('Another custom food already uses this barcode.');
  });

  it('returns true for a saved archive and refreshes the list', async () => {
    const { result } = await renderHook(() => useCustomFoods());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let ok = false;
    await act(async () => {
      ok = await result.current.archive('cf-1');
    });
    expect(ok).toBe(true);
    expect(archiveCustomFood).toHaveBeenCalledWith(expect.anything(), 'cf-1');
    expect(listCustomFoods).toHaveBeenCalledTimes(2);
  });

  it('runs one write at a time: a second call while one is running writes nothing', async () => {
    let finish: (value: unknown) => void = () => undefined;
    (updateCustomFood as jest.Mock).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { result } = await renderHook(() => useCustomFoods());
    await waitFor(() => expect(result.current.ready).toBe(true));

    let first: Promise<boolean> | undefined;
    let second = true;
    await act(async () => {
      first = result.current.update('cf-1', INPUT);
      second = await result.current.update('cf-1', INPUT);
    });
    expect(second).toBe(false);
    expect(updateCustomFood).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish({ ...OATS });
      await first;
    });
  });
});
