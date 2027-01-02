/**
 * The full wipe's runner. Device-free: everything it touches comes in through `WipeDeps`, so
 * tests pass fakes and the app passes `device.ts`.
 *
 * Gates, in order, before anything is deleted:
 * 1. the phrase is exactly `DELETE` (checked first, so a typo costs no PIN attempt);
 * 2. the app lock is on (the PIN is the only gate there is);
 * 3. the PIN is right (`checkPin` is the app lock's own check, with its wrong-PIN count and wait).
 * Then the steps run in plan order: `files`, and only if that succeeded, `key`.
 * One wipe at a time: a call while one is running returns `busy` and does nothing.
 */
import type { PinCheck } from '@/lock';

import { phraseMatches } from './plan';

export type WipeStep = 'pin' | 'files' | 'key';

export type WipeDeps = {
  /** True if the app lock is on (a PIN is set). */
  lockEnabled(): Promise<boolean>;
  /** The app lock's PIN check. Counts wrong PINs and enforces the wait, like the lock screen. */
  checkPin(pin: string): Promise<PinCheck>;
  /** Step `files`: every database, backup and temp file. Throws if any removal fails. */
  removeFiles(): Promise<void>;
  /** Step `key`: the database key in the secure store. Throws if it cannot be removed. */
  removeKey(): Promise<void>;
  /**
   * Called once, only after both steps succeeded. From then on this process must not use the
   * database again (see `markDatabaseWiped` in `src/db/connection.ts`).
   */
  markWiped(): void;
};

export type WipeInput = { pin: string; phrase: string };

export type WipeResult =
  | { status: 'wiped' }
  | { status: 'busy' }
  | {
      status: 'refused';
      reason: 'phrase' | 'lock-off' | 'wrong-pin' | 'wait';
      /** For `wait`: milliseconds until the next PIN may be tried. 0 otherwise. */
      retryAfterMs: number;
    }
  | { status: 'failed'; step: WipeStep; message: string };

export type Wipe = {
  wipeAllData(input: WipeInput): Promise<WipeResult>;
  /** True if the app lock is on. The screen asks this before it shows the PIN pad. */
  lockEnabled(): Promise<boolean>;
};

const FILES_FAILED =
  'Deleting the data files failed. The database key was kept, so the data is still encrypted and nothing is readable. Nothing is confirmed deleted; try again.';
const KEY_FAILED =
  'The data files were deleted. Only the database key is left; try again to remove it.';
const PIN_STEP_FAILED = 'The app lock could not be checked. Nothing was deleted.';

export function createWipe(deps: WipeDeps): Wipe {
  let running = false;

  async function run(input: WipeInput): Promise<WipeResult> {
    if (!phraseMatches(input.phrase)) return { status: 'refused', reason: 'phrase', retryAfterMs: 0 };

    let enabled: boolean;
    let check: PinCheck;
    try {
      enabled = await deps.lockEnabled();
      if (!enabled) return { status: 'refused', reason: 'lock-off', retryAfterMs: 0 };
      check = await deps.checkPin(input.pin);
    } catch {
      return { status: 'failed', step: 'pin', message: PIN_STEP_FAILED };
    }
    if (!check.ok) {
      return {
        status: 'refused',
        reason: check.reason === 'wrong' ? 'wrong-pin' : 'wait',
        retryAfterMs: check.retryAfterMs,
      };
    }

    try {
      await deps.removeFiles();
    } catch {
      return { status: 'failed', step: 'files', message: FILES_FAILED };
    }
    try {
      await deps.removeKey();
    } catch {
      return { status: 'failed', step: 'key', message: KEY_FAILED };
    }
    deps.markWiped();
    return { status: 'wiped' };
  }

  return {
    async wipeAllData(input) {
      if (running) return { status: 'busy' };
      running = true;
      try {
        return await run(input);
      } finally {
        running = false;
      }
    },
    lockEnabled: () => deps.lockEnabled(),
  };
}
