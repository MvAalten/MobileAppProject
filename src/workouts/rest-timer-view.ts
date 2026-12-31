/**
 * What the rest timer shows: a pure mapping from the rest state (`restTimer.ts`, the source of
 * truth) and the clock to text and button availability. No React, no device imports.
 */
import { isFinished, REST_MAX_SECONDS, remainingSeconds, type RestState } from './restTimer';

/** The rest after a completed working set, in seconds. One value for now (no per-exercise setting). */
export const REST_UI_DEFAULT_SECONDS = 90;

/** How much the "+15 s" button adds, in seconds. */
export const REST_UI_EXTEND_SECONDS = 15;

/** Text shown when the rest has run out or was skipped. */
export const REST_OVER_TEXT = 'Rest over';

export type RestViewPhase = 'idle' | 'running' | 'finished';

export type RestView = {
  phase: RestViewPhase;
  /** `mm:ss` while running, `Rest over` when finished, empty when idle. */
  text: string;
  /** True while running and a further +15 s keeps the total within the 1800 s limit. */
  canExtend: boolean;
};

/**
 * Format whole seconds as `mm:ss` (minutes may pass 59 but a rest is at most 30 minutes).
 * Throws `RangeError` for a negative or non-integer value; the message does not repeat the value.
 */
export function formatCountdown(seconds: number): string {
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 0) {
    throw new RangeError('countdown must be a whole number of seconds, 0 or more');
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** The view for `state` at `nowMs`. `null` (no rest started) is idle. */
export function restView(state: RestState | null, nowMs: number): RestView {
  if (state === null) {
    return { phase: 'idle', text: '', canExtend: false };
  }
  if (state.skipped || isFinished(state, nowMs)) {
    return { phase: 'finished', text: REST_OVER_TEXT, canExtend: false };
  }
  return {
    phase: 'running',
    text: formatCountdown(remainingSeconds(state, nowMs)),
    canExtend: state.durationSeconds + REST_UI_EXTEND_SECONDS <= REST_MAX_SECONDS,
  };
}
