/**
 * Rest timer: a pure state machine for the countdown after a set. No device imports, no storage,
 * no timers. Every function takes the current time as `nowMs` (ms since epoch), so the wall clock
 * is never read here and a clock change does not affect the result.
 *
 * The timer is in memory only. It is not persisted: an app restart loses it. The UI keeps the
 * `endsAt` instant, not a counter, so a backgrounded app catches up when it comes back.
 *
 * Bounds: a rest is a whole number of seconds from 5 to 1800 (30 minutes). `extendRest` adds 1 to
 * 600 seconds and refuses a total above 1800.
 */
import type { SetType } from './logging';

export const REST_MIN_SECONDS = 5;
export const REST_MAX_SECONDS = 1800;
export const REST_EXTEND_MIN_SECONDS = 1;
export const REST_EXTEND_MAX_SECONDS = 600;

/** Defaults per set type. The caller may override them. */
export const REST_DEFAULT_SECONDS: Record<SetType, number> = {
  warmup: 60,
  dropset: 30,
  bodyweight: 90,
  timed: 60,
  normal: 120,
  failure: 180,
  amrap: 180,
};

export type RestState = {
  startedAt: number;
  durationSeconds: number;
  endsAt: number;
  /** Set only by `skipRest`. A skipped rest is finished at any time, whatever `nowMs` is. */
  skipped?: true;
};

/** Thrown for input that breaks the rules; the message names the field, never the value. */
export class RestTimerInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestTimerInputError';
  }
}

function requireTime(nowMs: number): void {
  if (typeof nowMs !== 'number' || !Number.isInteger(nowMs)) {
    throw new RestTimerInputError('nowMs must be a whole number of milliseconds');
  }
}

function requireSeconds(seconds: number, min: number, max: number, field: string): void {
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < min || seconds > max) {
    throw new RestTimerInputError(`${field} must be a whole number from ${min} to ${max}`);
  }
}

/** Starts a rest of `seconds` (5 to 1800, whole number) at `nowMs`. */
export function startRest(nowMs: number, seconds: number): RestState {
  requireTime(nowMs);
  requireSeconds(seconds, REST_MIN_SECONDS, REST_MAX_SECONDS, 'seconds');
  return {
    startedAt: nowMs,
    durationSeconds: seconds,
    endsAt: nowMs + seconds * 1000,
  };
}

/** Whole seconds left at `nowMs`, rounded up, never below 0. */
export function remainingSeconds(state: RestState, nowMs: number): number {
  requireTime(nowMs);
  if (state.skipped) return 0;
  return Math.max(0, Math.ceil((state.endsAt - nowMs) / 1000));
}

/** True when no time is left at `nowMs`, including exactly at `endsAt`. */
export function isFinished(state: RestState, nowMs: number): boolean {
  return remainingSeconds(state, nowMs) === 0;
}

/**
 * Adds `seconds` (1 to 600) to the total of the rest. The end moves by the same amount, so the
 * extension counts from the original end. Refuses a total above 1800, refuses a skipped rest (skipping
 * ends it for good), and refuses a rest that has already finished at `nowMs` (its end would move into
 * the past, so the record would claim time that was never given).
 */
export function extendRest(state: RestState, seconds: number, nowMs: number): RestState {
  requireSeconds(seconds, REST_EXTEND_MIN_SECONDS, REST_EXTEND_MAX_SECONDS, 'extension');
  requireTime(nowMs);
  if (state.skipped) {
    throw new RestTimerInputError('a skipped rest cannot be extended');
  }
  if (isFinished(state, nowMs)) {
    throw new RestTimerInputError('a finished rest cannot be extended');
  }
  const total = state.durationSeconds + seconds;
  if (total > REST_MAX_SECONDS) {
    throw new RestTimerInputError(`total rest cannot exceed ${REST_MAX_SECONDS} seconds`);
  }
  return {
    startedAt: state.startedAt,
    durationSeconds: total,
    endsAt: state.endsAt + seconds * 1000,
  };
}

/** Ends the rest. The result has zero remaining at every `nowMs`. */
export function skipRest(state: RestState): RestState {
  return { ...state, skipped: true };
}

/** Default rest for a set type, in seconds. The caller may override it. */
export function defaultRestSeconds(setType: SetType): number {
  return REST_DEFAULT_SECONDS[setType];
}
