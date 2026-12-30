/**
 * The app lock: PIN (PBKDF2 record in the secure store), wrong-PIN delays, biometrics and
 * the lock-screen state machine. Screens use `defaultAppLock`; tests build their own with
 * `createAppLock` and a fake backend. The device is reached only through `@/platform`: the
 * secret store, `deviceCrypto` (random bytes, PBKDF2) and `biometrics`.
 */
import { biometrics, createSecretStore, deviceCrypto } from '@/platform';

import { createAppLock } from './app-lock';

export {
  AppLockError,
  createAppLock,
  type AppLock,
  type LockBackend,
  type LockStatus,
  type PinCheck,
} from './app-lock';
export { initialLockState, LOCK_TIMEOUT_MS, lockReducer, type LockEvent, type LockState } from './lock-state';
export type { BiometricAvailability, BiometricResult } from '@/platform';
export { isValidPin, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from './pin';

/**
 * The secret-store namespace of the app lock. On Android it is part of the Keystore key alias
 * (`AES/GCM/NoPadding:app-lock:keystoreUnauthenticated`), separate from the database key's
 * `fitness-db`, so the two never share a Keystore key.
 */
export const LOCK_SERVICE = 'app-lock';

const store = createSecretStore({ service: LOCK_SERVICE });

/**
 * True if the app lock can work on this device: a secret store and native PBKDF2, so Android
 * 8.0 (API 26) or newer. False on Android 7, iOS (no native PBKDF2 yet) and web.
 */
export const isAppLockSupported = store.support === 'available' && deviceCrypto.pbkdf2Available;

export const defaultAppLock = createAppLock({
  readItem: (name) => store.getItem(name),
  writeItem: (name, value) => store.setItem(name, value),
  deleteItem: (name) => store.deleteItem(name),
  derive: (password, saltHex, iterations, keyBytes) =>
    deviceCrypto.pbkdf2Sha256(password, saltHex, iterations, keyBytes),
  randomBytes: (count) => deviceCrypto.randomBytes(count),
  getBiometricAvailability: () => biometrics.getAvailability(),
  // The app PIN is the fallback, on the lock screen; the device PIN/pattern is not offered.
  authenticateWithBiometrics: ({ title, cancelLabel }) =>
    biometrics.authenticate({ title, cancelLabel, allowDeviceCredential: false }),
  now: () => Date.now(),
});
