/**
 * The platform interface: the only way feature code reaches device capabilities. Import
 * from `@/platform`, never from expo-secure-store, expo-file-system, expo-crypto,
 * expo-location, expo-camera, expo-local-authentication, op-sqlite or the local
 * `modules/pbkdf2` directly (ESLint `no-restricted-imports` enforces this outside
 * `src/platform/` and `src/db/native.ts` and `native.web.ts`).
 *
 * Each capability has an interface file (`secret-store.ts`, `files.ts`, `biometrics.ts`,
 * `location.ts`, `camera.ts`, `crypto.ts`), an Android implementation (`*.device.ts`) and a web
 * implementation (`*.device.web.ts`), which Metro picks for the web bundle. Check
 * `support` before calling: `not-implemented` methods reject with `NotImplementedError`,
 * `unavailable` (web) methods with `PlatformUnavailableError`.
 */
export {
  NotImplementedError,
  PlatformUnavailableError,
  type Capability,
  type CapabilityName,
  type CapabilitySupport,
  type PermissionState,
  type Subscription,
} from './common';

export type { CreateSecretStore, SecretStore, SecretStoreOptions } from './secret-store';
export { createSecretStore } from './secret-store.device';

export { InvalidPathError, type FileStore, type TempFile } from './files';
export { files } from './files.device';

export type {
  BiometricAvailability,
  BiometricPromptOptions,
  BiometricResult,
  Biometrics,
} from './biometrics';
export { biometrics } from './biometrics.device';

export type { GpsLocation, LocationFix, WatchOptions } from './location';
export { location } from './location.device';

export type { Barcode, BarcodeFormat, Camera } from './camera';
export { camera } from './camera.device';

export type { DeviceCrypto } from './crypto';
export { deviceCrypto } from './crypto.device';

export type { Vibrator } from './vibration';
export { vibration } from './vibration.device';
