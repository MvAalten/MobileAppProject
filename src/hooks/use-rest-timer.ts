/**
 * Holds one rest timer in component state. The `restTimer.ts` state machine is the source of
 * truth; this hook only keeps the state, asks the clock for `nowMs`, and re-renders once a second
 * while a rest is running (the display tick). The interval stops when the rest finishes and on
 * unmount.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  REST_UI_DEFAULT_SECONDS,
  REST_UI_EXTEND_SECONDS,
  restView,
  type RestView,
} from '@/workouts/rest-timer-view';
import {
  extendRest,
  RestTimerInputError,
  skipRest,
  startRest,
  type RestState,
} from '@/workouts/restTimer';

export type UseRestTimerOptions = {
  /** Clock in whole ms since the epoch. Defaults to `Date.now`; callers and tests may inject one. */
  now?: () => number;
  /** Called once when a rest runs out on its own. Not called when the rest is skipped. */
  onFinished?: () => void;
  /** Display tick in ms. Default 1000. */
  tickMs?: number;
};

export type RestTimerControls = {
  view: RestView;
  /** Starts a rest of `seconds` now (default 90). A running rest is replaced. */
  start: (seconds?: number) => void;
  /** Ends the rest now. No `onFinished` call. */
  skip: () => void;
  /** Adds 15 seconds. Does nothing when the rest is not running or the total would exceed 1800 s. */
  extend: () => void;
};

export function useRestTimer(options: UseRestTimerOptions = {}): RestTimerControls {
  const { now, tickMs = 1000 } = options;
  const clock = useCallback(() => (now ? now() : Date.now()), [now]);

  const [state, setState] = useState<RestState | null>(null);
  const [, setTick] = useState(0);

  const onFinishedRef = useRef(options.onFinished);
  useEffect(() => {
    onFinishedRef.current = options.onFinished;
  });
  // The rest that already called onFinished, so it fires once per rest.
  const firedForRef = useRef<RestState | null>(null);

  const nowMs = clock();
  const view = restView(state, nowMs);
  const running = view.phase === 'running';

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((t) => t + 1), tickMs);
    return () => clearInterval(id);
  }, [running, tickMs]);

  useEffect(() => {
    if (state && !state.skipped && view.phase === 'finished' && firedForRef.current !== state) {
      firedForRef.current = state;
      onFinishedRef.current?.();
    }
  }, [state, view.phase]);

  const start = useCallback(
    (seconds: number = REST_UI_DEFAULT_SECONDS) => {
      setState(startRest(clock(), seconds));
    },
    [clock],
  );

  const skip = useCallback(() => {
    setState((current) => (current ? skipRest(current) : current));
  }, []);

  const extend = useCallback(() => {
    const at = clock();
    setState((current) => {
      if (!current) return current;
      try {
        return extendRest(current, REST_UI_EXTEND_SECONDS, at);
      } catch (error) {
        // A finished, skipped or too long rest is refused by the state machine: keep the state.
        if (error instanceof RestTimerInputError) return current;
        throw error;
      }
    });
  }, [clock]);

  return { view, start, skip, extend };
}
