/**
 * Wrong-PIN delays. Pure functions over a small state that the lock store keeps in the
 * secure store, so the delay survives a force-stop or a restart.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * Wait after the nth wrong PIN in a row (index 0 = first wrong PIN). The first three are
 * free, for typos; then the wait grows to one hour, which stays for every later wrong PIN.
 * There is no wipe after N attempts: that would make a stranger able to delete all data.
 */
export const WRONG_PIN_DELAYS_MS: readonly number[] = [
  0,
  0,
  0,
  30 * SECOND,
  1 * MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  60 * MINUTE,
];

export type AttemptState = {
  /** Wrong PINs in a row (an attempt counts as wrong until it is proven right). */
  failures: number;
  /** Wall-clock time (ms) of the last counted attempt, or null if there were none. */
  lastFailureAt: number | null;
};

export const NO_ATTEMPTS: AttemptState = { failures: 0, lastFailureAt: null };

/** The wait that `failures` wrong PINs in a row cause. */
export function delayAfterFailures(failures: number): number {
  if (failures <= 0) return 0;
  const index = Math.min(failures, WRONG_PIN_DELAYS_MS.length) - 1;
  return WRONG_PIN_DELAYS_MS[index];
}

/**
 * Milliseconds until the next PIN may be tried; 0 if now. If the clock is before the last
 * attempt (it was set back), the full wait counts from now, so turning the clock back does
 * not skip it.
 */
export function retryAfterMs(state: AttemptState, now: number): number {
  const delay = delayAfterFailures(state.failures);
  if (delay === 0 || state.lastFailureAt === null) return 0;
  const elapsed = now - state.lastFailureAt;
  if (elapsed < 0) return delay;
  return Math.max(0, delay - elapsed);
}

/** State after one more counted attempt at `now`. */
export function recordFailure(state: AttemptState, now: number): AttemptState {
  return { failures: state.failures + 1, lastFailureAt: now };
}

const MAX_FAILURES = 1_000_000;

export function serializeAttempts(state: AttemptState): string {
  return JSON.stringify({ v: 1, failures: state.failures, last: state.lastFailureAt });
}

/**
 * Reads the stored state. Missing means no failures. A value that cannot be read (corrupt,
 * edited) is not treated as "no failures": it counts as the first attempt with a wait,
 * starting now.
 */
export function parseAttempts(value: string | null, now: number): AttemptState {
  if (value === null) return NO_ATTEMPTS;
  try {
    const data: unknown = JSON.parse(value);
    if (typeof data === 'object' && data !== null) {
      const { v, failures, last } = data as Record<string, unknown>;
      if (
        v === 1 &&
        Number.isInteger(failures) &&
        (failures as number) >= 0 &&
        (failures as number) <= MAX_FAILURES &&
        (last === null || (typeof last === 'number' && Number.isFinite(last)))
      ) {
        return { failures: failures as number, lastFailureAt: last as number | null };
      }
    }
  } catch {
    // fall through
  }
  return { failures: firstDelayedFailure(), lastFailureAt: now };
}

function firstDelayedFailure(): number {
  const index = WRONG_PIN_DELAYS_MS.findIndex((delay) => delay > 0);
  return index + 1;
}
