import {
  COPY_BUSY_MESSAGE,
  COPY_OPEN_WORKOUT_MESSAGE,
  copyBlockReason,
  copyResultSummary,
  copyRowCounts,
  copyRowTitle,
} from '@/workouts/copy-view-model';

// The copy view model must not load the device platform. This mock throws if anything requires it.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

describe('copy view model', () => {
  const started = new Date(2026, 2, 1, 10, 5).toISOString();

  it('blocks the copy while a workout is open, and says why', () => {
    expect(copyBlockReason({ openWorkoutId: 'wrk-1', busy: false })).toBe(COPY_OPEN_WORKOUT_MESSAGE);
    expect(copyBlockReason({ openWorkoutId: 'wrk-1', busy: true })).toBe(COPY_OPEN_WORKOUT_MESSAGE);
  });

  it('blocks the copy while another change is busy, and allows it otherwise', () => {
    expect(copyBlockReason({ openWorkoutId: null, busy: true })).toBe(COPY_BUSY_MESSAGE);
    expect(copyBlockReason({ openWorkoutId: null, busy: false })).toBeNull();
  });

  it('labels a picker row with the local start time and the counts', () => {
    expect(copyRowTitle({ startedAt: started })).toBe('2026-03-01 10:05');
    expect(copyRowCounts({ exerciseCount: 1, setCount: 1 })).toBe('1 exercise · 1 set');
    expect(copyRowCounts({ exerciseCount: 2, setCount: 6 })).toBe('2 exercises · 6 sets');
  });

  it('reports the copied counts and the source', () => {
    expect(copyResultSummary({ exerciseCount: 3, setCount: 9 }, { startedAt: started })).toBe(
      'Copied 3 exercises and 9 sets from 2026-03-01 10:05. A new workout is open.',
    );
    expect(copyResultSummary({ exerciseCount: 1, setCount: 1 }, { startedAt: started })).toBe(
      'Copied 1 exercise and 1 set from 2026-03-01 10:05. A new workout is open.',
    );
  });

  it('says plainly when the source had no exercises', () => {
    expect(copyResultSummary({ exerciseCount: 0, setCount: 0 }, { startedAt: started })).toBe(
      'That workout from 2026-03-01 10:05 had no exercises, so nothing was copied. A new workout is open.',
    );
  });
});
