// The History view model is device-free. This mock throws if anything loads the device platform.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by the History view model');
});

import {
  HISTORY_PAGE_SIZE,
  historyCounts,
  historyStatus,
  historyTitle,
  mergeHistoryPage,
  OPEN_WORKOUT_EDIT_MESSAGE,
  workoutChangeBlock,
  workoutDeleteSummary,
} from '@/workouts/history-view-model';
import type { LoggedExercise, LoggedSet, Workout } from '@/workouts/logging';
import type { WorkoutHistoryItem } from '@/workouts/workout-list';

function item(id: string, overrides: Partial<WorkoutHistoryItem> = {}): WorkoutHistoryItem {
  return {
    id,
    startedAt: '2026-03-01T10:00:00.000Z',
    finishedAt: '2026-03-01T11:00:00.000Z',
    note: null,
    exerciseCount: 0,
    setCount: 0,
    exercises: [],
    ...overrides,
  };
}

function set(id: string): LoggedSet {
  return {
    id,
    position: 0,
    setType: 'normal',
    reps: 5,
    weightKg: 50,
    enteredWeight: 50,
    enteredUnit: 'kg',
    durationSeconds: null,
    completedAt: '2026-03-01T10:05:00.000Z',
    createdAt: '2026-03-01T10:05:00.000Z',
  };
}

function entry(id: string, sets: LoggedSet[]): LoggedExercise {
  return {
    id,
    position: 0,
    exerciseId: 'ex-1',
    name: 'Squat',
    archived: false,
    supersetGroup: null,
    sets,
  };
}

function workout(exercises: LoggedExercise[]): Workout {
  return {
    id: 'wrk-1',
    startedAt: '2026-03-01T10:00:00.000Z',
    finishedAt: null,
    note: null,
    createdAt: '2026-03-01T10:00:00.000Z',
    exercises,
  };
}

describe('history view model', () => {
  it('uses a 20-workout page', () => {
    expect(HISTORY_PAGE_SIZE).toBe(20);
  });

  it('formats the start as local date and time', () => {
    const start = new Date(2026, 2, 1, 9, 5).toISOString();
    expect(historyTitle(start)).toBe('2026-03-01 09:05');
  });

  it('falls back to the raw text when the start does not parse', () => {
    expect(historyTitle('not a date')).toBe('not a date');
  });

  it('counts exercises and sets with singular and plural forms', () => {
    expect(historyCounts({ exerciseCount: 1, setCount: 1 })).toBe('1 exercise · 1 set');
    expect(historyCounts({ exerciseCount: 2, setCount: 0 })).toBe('2 exercises · 0 sets');
  });

  it('marks a workout without a finish time as open', () => {
    expect(historyStatus(null)).toBe('open');
    expect(historyStatus('2026-03-01T11:00:00.000Z')).toBe('finished');
  });

  it('appends a page in order and skips a workout that is already listed', () => {
    const merged = mergeHistoryPage([item('a'), item('b')], [item('b'), item('c'), item('d')]);
    expect(merged.map((row) => row.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('blocks changes to an open workout and allows a finished one', () => {
    expect(workoutChangeBlock(null)).toBe(OPEN_WORKOUT_EDIT_MESSAGE);
    expect(workoutChangeBlock('2026-03-01T11:00:00.000Z')).toBeNull();
  });

  it('says what the delete will remove, in counts', () => {
    const summary = workoutDeleteSummary(workout([entry('e1', [set('s1'), set('s2')]), entry('e2', [set('s3')])]));
    expect(summary).toBe('Deletes 2 exercises and 3 sets. This cannot be undone.');
    expect(workoutDeleteSummary(workout([entry('e1', [set('s1')])]))).toBe(
      'Deletes 1 exercise and 1 set. This cannot be undone.',
    );
  });
});
