import {
  defaultRestSeconds,
  extendRest,
  isFinished,
  remainingSeconds,
  RestTimerInputError,
  skipRest,
  startRest,
} from '@/workouts/restTimer';
import { SET_TYPES } from '@/workouts/logging';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

describe('defaultRestSeconds', () => {
  it('gives the default for each set type', () => {
    expect(defaultRestSeconds('warmup')).toBe(60);
    expect(defaultRestSeconds('dropset')).toBe(30);
    expect(defaultRestSeconds('bodyweight')).toBe(90);
    expect(defaultRestSeconds('timed')).toBe(60);
    expect(defaultRestSeconds('normal')).toBe(120);
    expect(defaultRestSeconds('failure')).toBe(180);
    expect(defaultRestSeconds('amrap')).toBe(180);
  });

  it('has a default for every set type in logging.ts', () => {
    for (const setType of SET_TYPES) {
      const seconds = defaultRestSeconds(setType);
      expect(Number.isInteger(seconds)).toBe(true);
      expect(seconds).toBeGreaterThanOrEqual(5);
      expect(seconds).toBeLessThanOrEqual(1800);
    }
  });
});

describe('startRest bounds', () => {
  it('accepts 5 and 1800 seconds', () => {
    expect(startRest(T0, 5)).toEqual({ startedAt: T0, durationSeconds: 5, endsAt: T0 + 5000 });
    expect(startRest(T0, 1800)).toEqual({
      startedAt: T0,
      durationSeconds: 1800,
      endsAt: T0 + 1800 * 1000,
    });
  });

  it('refuses 4 and 1801', () => {
    expect(() => startRest(T0, 4)).toThrow(RestTimerInputError);
    expect(() => startRest(T0, 1801)).toThrow(RestTimerInputError);
    expect(() => startRest(T0, 0)).toThrow(RestTimerInputError);
    expect(() => startRest(T0, -5)).toThrow(RestTimerInputError);
  });

  it('refuses non-integers', () => {
    expect(() => startRest(T0, 60.5)).toThrow(RestTimerInputError);
    expect(() => startRest(T0, Number.NaN)).toThrow(RestTimerInputError);
    expect(() => startRest(T0, Number.POSITIVE_INFINITY)).toThrow(RestTimerInputError);
  });

  it('refuses a non-finite nowMs', () => {
    expect(() => startRest(Number.NaN, 60)).toThrow(RestTimerInputError);
  });

  it('names its error class', () => {
    expect.assertions(2);
    try {
      startRest(T0, 2);
    } catch (error) {
      expect(error).toBeInstanceOf(RestTimerInputError);
      expect((error as Error).name).toBe('RestTimerInputError');
    }
  });
});

describe('remainingSeconds', () => {
  const state = startRest(T0, 60);

  it('is the full duration at the start', () => {
    expect(remainingSeconds(state, T0)).toBe(60);
  });

  it('rounds up a partial second', () => {
    expect(remainingSeconds(state, T0 + 1)).toBe(60);
    expect(remainingSeconds(state, T0 + 1000)).toBe(59);
    expect(remainingSeconds(state, T0 + 1001)).toBe(59);
    expect(remainingSeconds(state, T0 + 59_999)).toBe(1);
    expect(remainingSeconds(state, T0 + 59_001)).toBe(1);
  });

  it('never goes below 0', () => {
    expect(remainingSeconds(state, T0 + 60_000)).toBe(0);
    expect(remainingSeconds(state, T0 + 60_001)).toBe(0);
    expect(remainingSeconds(state, T0 + 10 * 60_000)).toBe(0);
  });
});

describe('isFinished', () => {
  const state = startRest(T0, 10);

  it('is false while time is left', () => {
    expect(isFinished(state, T0)).toBe(false);
    expect(isFinished(state, T0 + 9_999)).toBe(false);
  });

  it('is true at the exact end', () => {
    expect(isFinished(state, T0 + 10_000)).toBe(true);
  });

  it('stays true after the end', () => {
    expect(isFinished(state, T0 + 10_001)).toBe(true);
  });
});

describe('extendRest', () => {
  it('adds seconds to the total and moves the end', () => {
    const state = startRest(T0, 60);
    const extended = extendRest(state, 30);
    expect(extended).toEqual({ startedAt: T0, durationSeconds: 90, endsAt: T0 + 90_000 });
    expect(remainingSeconds(extended, T0 + 60_000)).toBe(30);
  });

  it('accepts 1 and 600 seconds', () => {
    expect(extendRest(startRest(T0, 60), 1).durationSeconds).toBe(61);
    expect(extendRest(startRest(T0, 60), 600).durationSeconds).toBe(660);
  });

  it('refuses 0, 601 and non-integers', () => {
    const state = startRest(T0, 60);
    expect(() => extendRest(state, 0)).toThrow(RestTimerInputError);
    expect(() => extendRest(state, 601)).toThrow(RestTimerInputError);
    expect(() => extendRest(state, 2.5)).toThrow(RestTimerInputError);
  });

  it('refuses a total above 1800 and accepts exactly 1800', () => {
    const state = startRest(T0, 1500);
    expect(extendRest(state, 300).durationSeconds).toBe(1800);
    expect(() => extendRest(state, 301)).toThrow(RestTimerInputError);
    expect(() => extendRest(startRest(T0, 1800), 1)).toThrow(RestTimerInputError);
  });

  it('does not change the original state', () => {
    const state = startRest(T0, 60);
    extendRest(state, 30);
    expect(state.durationSeconds).toBe(60);
    expect(state.endsAt).toBe(T0 + 60_000);
  });

  it('refuses to extend a skipped rest', () => {
    expect(() => extendRest(skipRest(startRest(T0, 60)), 10)).toThrow(RestTimerInputError);
  });
});

describe('skipRest', () => {
  const state = startRest(T0, 120);

  it('is finished at any time', () => {
    const skipped = skipRest(state);
    expect(remainingSeconds(skipped, T0)).toBe(0);
    expect(remainingSeconds(skipped, T0 + 1)).toBe(0);
    expect(remainingSeconds(skipped, T0 + 119_000)).toBe(0);
    expect(remainingSeconds(skipped, T0 - 60_000)).toBe(0);
    expect(isFinished(skipped, T0 - 60_000)).toBe(true);
  });

  it('does not change the original state', () => {
    skipRest(state);
    expect(isFinished(state, T0)).toBe(false);
  });
});

describe('wall clock', () => {
  it('uses only nowMs: the same nowMs always gives the same answer', () => {
    const state = startRest(T0, 30);
    const later = T0 + 12_345;
    const first = remainingSeconds(state, later);
    // Nothing else is read between the two calls (no Date.now, no timers).
    expect(remainingSeconds(state, later)).toBe(first);
    expect(first).toBe(18);
  });

  it('keeps the end instant fixed; the caller supplies a new nowMs after a clock change', () => {
    const state = startRest(T0, 60);
    // A clock change only shows up as a different nowMs passed in; the end instant does not move.
    expect(remainingSeconds(state, T0 + 30_000)).toBe(30);
    expect(state.endsAt).toBe(T0 + 60_000);
  });
});
