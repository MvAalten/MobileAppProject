import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getDatabase } from '@/db';
import { listCustomFoods } from '@/food/custom-foods';
import { archivePreset, createPreset, listPresets, logPreset } from '@/food/presets';
import { useMealPresets } from '@/hooks/use-meal-presets';

jest.mock('@/db', () => ({ getDatabase: jest.fn() }));
jest.mock('@/platform', () => ({ deviceCrypto: { randomBytes: jest.fn() } }));
jest.mock('@/food/custom-foods', () => ({ listCustomFoods: jest.fn() }));
jest.mock('@/food/presets', () => ({
  ...jest.requireActual('@/food/presets'),
  listPresets: jest.fn(),
  createPreset: jest.fn(),
  archivePreset: jest.fn(),
  unarchivePreset: jest.fn(),
  logPreset: jest.fn(),
}));

const PRESETS = [{ id: 'mp-1', name: 'Breakfast', archived: false, itemCount: 2 }];

beforeEach(() => {
  jest.clearAllMocks();
  (getDatabase as jest.Mock).mockResolvedValue({ connection: { execute: jest.fn() } });
  (listPresets as jest.Mock).mockResolvedValue(PRESETS);
  (listCustomFoods as jest.Mock).mockResolvedValue([{ id: 'cf-1', name: 'Oats' }]);
  (logPreset as jest.Mock).mockResolvedValue(2);
  (archivePreset as jest.Mock).mockResolvedValue({});
  (createPreset as jest.Mock).mockResolvedValue({ id: 'mp-2' });
});

describe('useMealPresets', () => {
  it('loads every preset (archived included) and the active foods', async () => {
    const { result } = await renderHook(() => useMealPresets());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(listPresets).toHaveBeenCalledWith(expect.anything(), { includeArchived: true });
    expect(result.current.presets).toEqual(PRESETS);
    expect(result.current.foods).toEqual([{ id: 'cf-1', name: 'Oats' }]);
    expect(result.current.error).toBeNull();
  });

  it('logs to the day it is given and returns the entries written', async () => {
    const { result } = await renderHook(() => useMealPresets());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let written: number | null = null;
    await act(async () => {
      written = await result.current.logToDay('mp-1', '2026-01-05');
    });
    expect(written).toBe(2);
    expect(logPreset).toHaveBeenCalledWith(expect.anything(), 'mp-1', '2026-01-05', expect.anything());
  });

  it('appends once when logging is tapped twice at the same time', async () => {
    let release: (value: number) => void = () => {};
    (logPreset as jest.Mock).mockImplementationOnce(() => new Promise<number>((resolve) => (release = resolve)));
    const { result } = await renderHook(() => useMealPresets());
    await waitFor(() => expect(result.current.ready).toBe(true));

    let first: Promise<number | null> = Promise.resolve(null);
    let second: number | null = 99;
    await act(async () => {
      first = result.current.logToDay('mp-1', '2026-01-05');
      second = await result.current.logToDay('mp-1', '2026-01-05');
    });
    expect(second).toBeNull();
    await act(async () => {
      release(2);
      await first;
    });
    expect(logPreset).toHaveBeenCalledTimes(1);
  });

  it('shows a refused log as an error and returns null, never a success', async () => {
    (logPreset as jest.Mock).mockRejectedValueOnce(new Error('"Oats" is archived, so it cannot be used in a meal preset.'));
    const { result } = await renderHook(() => useMealPresets());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let written: number | null = 5;
    await act(async () => {
      written = await result.current.logToDay('mp-1', '2026-01-05');
    });
    expect(written).toBeNull();
    expect(result.current.error).toContain('is archived');
  });

  it('reports a create as saved only when the data layer accepted it', async () => {
    (createPreset as jest.Mock).mockRejectedValueOnce(new Error('A meal preset needs from 1 to 50 items.'));
    const { result } = await renderHook(() => useMealPresets());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let created: unknown = 'unset';
    await act(async () => {
      created = await result.current.create('Lunch', []);
    });
    expect(created).toBeNull();
    expect(result.current.error).toBe('A meal preset needs from 1 to 50 items.');
  });

  it('archives through the data layer and reports success', async () => {
    const { result } = await renderHook(() => useMealPresets());
    await waitFor(() => expect(result.current.ready).toBe(true));
    let ok = false;
    await act(async () => {
      ok = await result.current.archive('mp-1');
    });
    expect(ok).toBe(true);
    expect(archivePreset).toHaveBeenCalledWith(expect.anything(), 'mp-1');
  });
});
