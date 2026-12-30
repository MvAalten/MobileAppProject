/**
 * The app lock's stored state and every operation on it: turn on with a PIN, check a PIN
 * (with the wrong-PIN delay), change the PIN, turn off, and biometrics. Everything lives in
 * the secure store under its own service (`LOCK_SERVICE` in `index.ts`), never in the database.
 *
 * Items:
 * - `pin_hash_v1`: the PBKDF2 record from `pin.ts`. Its presence means the lock is on.
 * - `attempts_v1`: wrong PINs in a row and the time of the last one (`rate-limit.ts`).
 * - `biometrics_v1`: `"1"` when unlocking with a fingerprint is allowed.
 */
import { hashPin, isValidPin, verifyPin, type Derive } from './pin';
import {
  parseAttempts,
  recordFailure,
  retryAfterMs,
  serializeAttempts,
  type AttemptState,
} from './rate-limit';
import type { BiometricAvailability, BiometricResult } from '@/platform/biometrics';

export const PIN_ITEM = 'pin_hash_v1';
export const ATTEMPTS_ITEM = 'attempts_v1';
export const BIOMETRICS_ITEM = 'biometrics_v1';

/** What the app lock needs from the device; `index.ts` builds the real one from `@/platform`. */
export type LockBackend = {
  readItem(name: string): Promise<string | null>;
  writeItem(name: string, value: string): Promise<void>;
  deleteItem(name: string): Promise<void>;
  derive: Derive;
  randomBytes(count: number): Promise<Uint8Array>;
  getBiometricAvailability(): Promise<BiometricAvailability>;
  authenticateWithBiometrics(options: { title: string; cancelLabel: string }): Promise<BiometricResult>;
  /** Wall-clock milliseconds. */
  now(): number;
};

export type LockStatus = {
  enabled: boolean;
  /** Unlocking with a fingerprint is allowed (only ever true while `enabled`). */
  biometrics: boolean;
};

export type PinCheck =
  | { ok: true }
  /** Wrong PIN. `retryAfterMs` is the wait before the next try (0 = none). */
  | { ok: false; reason: 'wrong'; retryAfterMs: number }
  /** Still waiting after earlier wrong PINs; the PIN was not checked. */
  | { ok: false; reason: 'wait'; retryAfterMs: number };

export class AppLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppLockError';
  }
}

export const BIOMETRIC_PROMPT = { title: 'Unlock with fingerprint', cancelLabel: 'Use PIN' };

export type AppLock = ReturnType<typeof createAppLock>;

export function createAppLock(backend: LockBackend) {
  const crypto = { derive: backend.derive, randomBytes: backend.randomBytes };

  // One operation at a time, so two quick PIN entries cannot both pass the wait check.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  }

  async function readAttempts(): Promise<AttemptState> {
    return parseAttempts(await backend.readItem(ATTEMPTS_ITEM), backend.now());
  }

  async function readRecord(): Promise<string> {
    const record = await backend.readItem(PIN_ITEM);
    if (record === null) throw new AppLockError('The app lock is off.');
    return record;
  }

  /**
   * Counts the attempt before checking it, so killing the app during the (slow) check
   * cannot skip the count. A right PIN clears the count again.
   */
  async function checkPinNow(pin: string): Promise<PinCheck> {
    const record = await readRecord();
    const attempts = await readAttempts();
    const wait = retryAfterMs(attempts, backend.now());
    if (wait > 0) return { ok: false, reason: 'wait', retryAfterMs: wait };

    const counted = recordFailure(attempts, backend.now());
    await backend.writeItem(ATTEMPTS_ITEM, serializeAttempts(counted));
    if (await verifyPin(pin, record, crypto)) {
      await backend.deleteItem(ATTEMPTS_ITEM);
      return { ok: true };
    }
    return { ok: false, reason: 'wrong', retryAfterMs: retryAfterMs(counted, backend.now()) };
  }

  async function newRecord(pin: string): Promise<string> {
    if (!isValidPin(pin)) throw new AppLockError('A PIN has 4 to 8 digits.');
    return hashPin(pin, crypto);
  }

  return {
    getStatus: () =>
      serial(async (): Promise<LockStatus> => {
        const enabled = (await backend.readItem(PIN_ITEM)) !== null;
        const biometrics = enabled && (await backend.readItem(BIOMETRICS_ITEM)) === '1';
        return { enabled, biometrics };
      }),

    /** Milliseconds until the next PIN may be tried (0 = now). */
    getRetryAfter: () => serial(async () => retryAfterMs(await readAttempts(), backend.now())),

    checkPin: (pin: string) => serial(() => checkPinNow(pin)),

    /** Turns the lock on with a new PIN. Fails if it is already on. */
    enable: (pin: string) =>
      serial(async () => {
        if ((await backend.readItem(PIN_ITEM)) !== null) throw new AppLockError('The app lock is already on.');
        const record = await newRecord(pin);
        await backend.deleteItem(BIOMETRICS_ITEM);
        await backend.deleteItem(ATTEMPTS_ITEM);
        await backend.writeItem(PIN_ITEM, record);
      }),

    /** Replaces the PIN after checking the current one (which counts as an attempt). */
    changePin: (currentPin: string, newPin: string) =>
      serial(async (): Promise<PinCheck> => {
        if (!isValidPin(newPin)) throw new AppLockError('A PIN has 4 to 8 digits.');
        const check = await checkPinNow(currentPin);
        if (!check.ok) return check;
        await backend.writeItem(PIN_ITEM, await newRecord(newPin));
        return check;
      }),

    /** Turns the lock off after checking the PIN, and forgets the PIN and biometrics. */
    disable: (pin: string) =>
      serial(async (): Promise<PinCheck> => {
        const check = await checkPinNow(pin);
        if (!check.ok) return check;
        await backend.deleteItem(BIOMETRICS_ITEM);
        await backend.deleteItem(PIN_ITEM);
        await backend.deleteItem(ATTEMPTS_ITEM);
        return check;
      }),

    getBiometricAvailability: () => backend.getBiometricAvailability(),

    /**
     * Allows or stops fingerprint unlock. Allowing needs a PIN and a successful fingerprint
     * prompt now, so it is only switched on when it works.
     */
    setBiometrics: (enabled: boolean) =>
      serial(async (): Promise<BiometricResult> => {
        if (!enabled) {
          await backend.deleteItem(BIOMETRICS_ITEM);
          return { ok: true };
        }
        await readRecord();
        if ((await backend.getBiometricAvailability()) !== 'available') {
          return { ok: false, reason: 'unavailable' };
        }
        const result = await backend.authenticateWithBiometrics({
          title: 'Confirm fingerprint',
          cancelLabel: 'Cancel',
        });
        if (result.ok) await backend.writeItem(BIOMETRICS_ITEM, '1');
        return result;
      }),

    /**
     * Unlock with the fingerprint prompt, if allowed. A success also clears the wrong-PIN
     * count: the owner has proven who they are.
     */
    unlockWithBiometrics: () =>
      serial(async (): Promise<BiometricResult> => {
        await readRecord();
        if ((await backend.readItem(BIOMETRICS_ITEM)) !== '1') return { ok: false, reason: 'unavailable' };
        if ((await backend.getBiometricAvailability()) !== 'available') {
          return { ok: false, reason: 'unavailable' };
        }
        const result = await backend.authenticateWithBiometrics(BIOMETRIC_PROMPT);
        if (result.ok) await backend.deleteItem(ATTEMPTS_ITEM);
        return result;
      }),
  };
}

