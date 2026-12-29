/**
 * When the lock screen shows: a pure reducer, so every transition is testable without React
 * or AppState.
 *
 * - Cold start: `loading` (nothing of the app is drawn) until the stored status is read,
 *   then `locked` if the lock is on, else `unlocked`. A read error gives `error`, which also
 *   draws nothing of the app (fail closed).
 * - Background → foreground: locks again if the app was in the background for at least
 *   `LOCK_TIMEOUT_MS`, or if the clock went backwards in between.
 * - The app's screens are mounted only after the first unlock of this run (`contentReady`),
 *   so nothing is read from the database before the PIN is known. After that they stay
 *   mounted under the lock screen, hidden from view and from accessibility services.
 */

/** Time in the background after which the app locks again. */
export const LOCK_TIMEOUT_MS = 30_000;

export type LockPhase = 'loading' | 'error' | 'locked' | 'unlocked';

export type LockState = {
  phase: LockPhase;
  /** The lock is on (a PIN is set). */
  enabled: boolean;
  /** Fingerprint unlock is allowed. */
  biometrics: boolean;
  /** The app's screens may be mounted: true after the first unlock of this run. */
  contentReady: boolean;
  /** Wall-clock time the app went to the background, while unlocked. */
  backgroundAt: number | null;
  /** Bumped every time the lock screen appears, so it can offer the fingerprint once per lock. */
  lockCount: number;
};

export type LockEvent =
  | { type: 'loaded'; enabled: boolean; biometrics: boolean }
  | { type: 'load-failed' }
  | { type: 'retry' }
  | { type: 'background'; at: number }
  | { type: 'foreground'; at: number }
  | { type: 'unlocked' }
  /** Settings turned the lock on, changed biometrics, or turned it off. */
  | { type: 'settings-changed'; enabled: boolean; biometrics: boolean };

export const initialLockState: LockState = {
  phase: 'loading',
  enabled: false,
  biometrics: false,
  contentReady: false,
  backgroundAt: null,
  lockCount: 0,
};

function lock(state: LockState): LockState {
  return { ...state, phase: 'locked', backgroundAt: null, lockCount: state.lockCount + 1 };
}

export function lockReducer(state: LockState, event: LockEvent): LockState {
  switch (event.type) {
    case 'loaded':
      if (state.phase !== 'loading') return state;
      if (event.enabled) {
        return lock({ ...state, enabled: true, biometrics: event.biometrics });
      }
      return { ...state, phase: 'unlocked', enabled: false, biometrics: false, contentReady: true };

    case 'load-failed':
      return state.phase === 'loading' ? { ...state, phase: 'error' } : state;

    case 'retry':
      return state.phase === 'error' ? { ...state, phase: 'loading' } : state;

    case 'background':
      if (state.phase !== 'unlocked' || !state.enabled) return state;
      // Keep the first time if several background events arrive.
      return state.backgroundAt === null ? { ...state, backgroundAt: event.at } : state;

    case 'foreground': {
      if (state.phase !== 'unlocked' || state.backgroundAt === null) return state;
      const away = event.at - state.backgroundAt;
      if (state.enabled && (away >= LOCK_TIMEOUT_MS || away < 0)) return lock(state);
      return { ...state, backgroundAt: null };
    }

    case 'unlocked':
      if (state.phase !== 'locked') return state;
      return { ...state, phase: 'unlocked', contentReady: true, backgroundAt: null };

    case 'settings-changed':
      return {
        ...state,
        enabled: event.enabled,
        biometrics: event.enabled && event.biometrics,
        backgroundAt: null,
      };
  }
}
