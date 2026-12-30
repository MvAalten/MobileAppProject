import {
  delayAfterFailures,
  NO_ATTEMPTS,
  parseAttempts,
  recordFailure,
  retryAfterMs,
  serializeAttempts,
  WRONG_PIN_DELAYS_MS,
} from '@/lock/rate-limit';

describe('wrong-PIN delays', () => {
  it('lets three typos through, then waits longer each time, up to one hour', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 50].map(delayAfterFailures)).toEqual([
      0, 0, 0, 0, 30_000, 60_000, 300_000, 900_000, 1_800_000, 3_600_000, 3_600_000,
    ]);
  });

  it('never decreases', () => {
    for (let i = 1; i < WRONG_PIN_DELAYS_MS.length; i++) {
      expect(WRONG_PIN_DELAYS_MS[i]).toBeGreaterThanOrEqual(WRONG_PIN_DELAYS_MS[i - 1]);
    }
  });

  it('counts down from the last attempt', () => {
    const state = { failures: 4, lastFailureAt: 10_000 };
    expect(retryAfterMs(state, 10_000)).toBe(30_000);
    expect(retryAfterMs(state, 25_000)).toBe(15_000);
    expect(retryAfterMs(state, 40_000)).toBe(0);
    expect(retryAfterMs(state, 99_000)).toBe(0);
  });

  it('restarts the full wait if the clock was set back', () => {
    expect(retryAfterMs({ failures: 5, lastFailureAt: 10_000 }, 9_000)).toBe(60_000);
  });

  it('has no wait without failures or without a time', () => {
    expect(retryAfterMs(NO_ATTEMPTS, 0)).toBe(0);
    expect(retryAfterMs({ failures: 2, lastFailureAt: 5 }, 5)).toBe(0);
    expect(retryAfterMs({ failures: 6, lastFailureAt: null }, 5)).toBe(0);
  });

  it('records a failure with its time', () => {
    expect(recordFailure(NO_ATTEMPTS, 7)).toEqual({ failures: 1, lastFailureAt: 7 });
    expect(recordFailure({ failures: 3, lastFailureAt: 1 }, 9)).toEqual({ failures: 4, lastFailureAt: 9 });
  });
});

describe('stored attempt state', () => {
  it('round-trips', () => {
    const state = { failures: 6, lastFailureAt: 123_456 };
    expect(parseAttempts(serializeAttempts(state), 0)).toEqual(state);
    expect(parseAttempts(serializeAttempts(NO_ATTEMPTS), 0)).toEqual(NO_ATTEMPTS);
  });

  it('treats a missing value as no failures', () => {
    expect(parseAttempts(null, 5)).toEqual(NO_ATTEMPTS);
  });

  it.each([
    'not json',
    '[]',
    'null',
    '{"v":2,"failures":1,"last":1}',
    '{"v":1,"failures":-1,"last":1}',
    '{"v":1,"failures":1.5,"last":1}',
    '{"v":1,"failures":"9","last":1}',
    '{"v":1,"failures":1,"last":"x"}',
    '{"v":1,"failures":99999999999,"last":1}',
  ])('treats a corrupt value (%s) as the first delayed attempt, starting now', (value) => {
    const state = parseAttempts(value, 50_000);
    expect(state).toEqual({ failures: 4, lastFailureAt: 50_000 });
    expect(retryAfterMs(state, 50_000)).toBe(30_000);
  });
});
