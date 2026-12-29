import { renderHook, act } from '@testing-library/react-native';

import { checkStorage, type StorageStatus } from '@/db';
import { useStorageStatus } from '@/hooks/use-storage-status';

jest.mock('@/db', () => ({ checkStorage: jest.fn() }));

// Wrap useState so the test can see whether a setter is called after unmount.
const mockSetters: jest.Mock[] = [];
jest.mock('react', () => {
  const actual = jest.requireActual('react');
  return {
    ...actual,
    useState: (initial: unknown) => {
      const [value, set] = actual.useState(initial);
      const spy = jest.fn(set);
      mockSetters.push(spy);
      return [value, spy];
    },
  };
});

const mockCheck = checkStorage as jest.Mock;

function gate() {
  let resolve!: (status: StorageStatus) => void;
  const promise = new Promise<StorageStatus>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('useStorageStatus', () => {
  beforeEach(() => mockCheck.mockReset());
  afterEach(() => jest.restoreAllMocks());

  it('starts as checking, then shows the result', async () => {
    const g = gate();
    mockCheck.mockReturnValue(g.promise);
    const { result } = await renderHook(() => useStorageStatus());
    expect(result.current).toEqual({ state: 'checking' });
    await act(async () => g.resolve({ state: 'unavailable' }));
    expect(result.current).toEqual({ state: 'unavailable' });
  });

  it('does not set state or throw when the check resolves after unmount', async () => {
    const g = gate();
    mockCheck.mockReturnValue(g.promise);
    mockSetters.length = 0;
    const { unmount, result } = await renderHook(() => useStorageStatus());
    await unmount();
    await act(async () => g.resolve({ state: 'encrypted', cipherVersion: '4', schemaVersion: 1 }));

    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(mockSetters.length).toBeGreaterThan(0);
    for (const spy of mockSetters) expect(spy).not.toHaveBeenCalled();
    expect(result.current).toEqual({ state: 'checking' });
  });
});
