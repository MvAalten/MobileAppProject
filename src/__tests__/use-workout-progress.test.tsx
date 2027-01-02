import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getDatabase } from '@/db';
import { useWorkoutProgress } from '@/hooks/use-workout-progress';
import { listExercises } from '@/exercises/library';
import { getPersonalRecords, getProgressSeries } from '@/workouts/records';
import { getWeightUnitPreference } from '@/workouts/units-preference';

jest.mock('@/db', () => ({ getDatabase: jest.fn() }));
jest.mock('@/exercises/library', () => ({ listExercises: jest.fn() }));
jest.mock('@/workouts/records', () => ({ getPersonalRecords: jest.fn(), getProgressSeries: jest.fn() }));
jest.mock('@/workouts/units-preference', () => ({ getWeightUnitPreference: jest.fn() }));

const NONE = { heaviest: null, mostReps: null, bestEstimated1Rm: null };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const exercises = [
  { id: 'ex-a', name: 'Bench press', archived: false },
  { id: 'ex-b', name: 'Squat', archived: false },
] as never;

beforeEach(() => {
  jest.clearAllMocks();
  (getDatabase as jest.Mock).mockResolvedValue({ connection: { execute: jest.fn() } });
  (listExercises as jest.Mock).mockResolvedValue(exercises);
  (getWeightUnitPreference as jest.Mock).mockResolvedValue('kg');
  (getPersonalRecords as jest.Mock).mockResolvedValue(NONE);
  (getProgressSeries as jest.Mock).mockResolvedValue([]);
});

describe('useWorkoutProgress', () => {
  it('loads the library and unit, then reads records and series for the picked exercise', async () => {
    const { result } = await renderHook(() => useWorkoutProgress());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.library).toHaveLength(2);

    await act(async () => {
      result.current.selectExercise('ex-a');
    });
    await waitFor(() => expect(result.current.result).not.toBeNull());
    expect(getPersonalRecords).toHaveBeenCalledWith(expect.anything(), 'ex-a');
    expect(getProgressSeries).toHaveBeenCalledWith(expect.anything(), 'ex-a', { metric: 'best1Rm' });
    expect(result.current.result?.exerciseId).toBe('ex-a');
  });

  it('drops a slow result for an exercise that is no longer chosen', async () => {
    const slow = deferred<typeof NONE>();
    (getPersonalRecords as jest.Mock).mockImplementation((_sql, id: string) =>
      id === 'ex-a' ? slow.promise : Promise.resolve(NONE),
    );
    const { result } = await renderHook(() => useWorkoutProgress());
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => {
      result.current.selectExercise('ex-a');
    });
    await act(async () => {
      result.current.clearExercise();
    });
    await act(async () => {
      result.current.selectExercise('ex-b');
    });
    // One read at a time: ex-b waits until the ex-a read finishes, then its result replaces ex-a's.
    await act(async () => {
      slow.resolve(NONE);
      await slow.promise;
    });
    await waitFor(() => expect(result.current.result?.exerciseId).toBe('ex-b'));
    expect(getPersonalRecords).toHaveBeenCalledWith(expect.anything(), 'ex-b');
    expect(result.current.result?.exerciseId).not.toBe('ex-a');
  });

  it('shows a read error and no result, never an empty list', async () => {
    (getPersonalRecords as jest.Mock).mockRejectedValue(new Error('disk read failed'));
    const { result } = await renderHook(() => useWorkoutProgress());
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => {
      result.current.selectExercise('ex-a');
    });
    await waitFor(() => expect(result.current.error).toBe('disk read failed'));
    expect(result.current.result).toBeNull();
  });
});
