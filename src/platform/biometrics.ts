/**
 * Biometrics for the app lock: fingerprint/face through the system prompt, with the device
 * PIN/pattern as an optional fallback. The app's own PIN is not part of this capability.
 *
 * Library: `expo-local-authentication` (MIT; a decision of the app lock ticket, see
 * docs/decisions.md). On Android it uses AndroidX `BiometricPrompt` (`androidx.biometric`,
 * Apache-2.0): open source, no Google Play services, no network. Only Class 3 ("strong")
 * biometrics count. `USE_BIOMETRIC` is allowed in app.json; `USE_FINGERPRINT` stays blocked,
 * so below Android 9 (API 28) `getAvailability()` reports `no-hardware`.
 *
 * Implementations: `biometrics.device.ts` (Android) and `biometrics.device.web.ts` (web:
 * rejects with `PlatformUnavailableError`).
 */
import type { Capability } from './common';

/** Whether a biometric prompt can be shown now. */
export type BiometricAvailability =
  /** Hardware present and at least one biometric enrolled. */
  | 'available'
  | 'no-hardware'
  /** Hardware present, but the user enrolled no fingerprint/face. */
  | 'not-enrolled';

export type BiometricPromptOptions = {
  /** Title of the system prompt, for example "Unlock". */
  title: string;
  /** Label of the cancel button. */
  cancelLabel?: string;
  /** Allow the device PIN/pattern/password instead of a biometric. Default false. */
  allowDeviceCredential?: boolean;
};

export type BiometricResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        /** The user or the system closed the prompt. */
        | 'cancelled'
        /** Too many attempts; biometrics are locked for a while. */
        | 'lockout'
        /** Not available any more (for example the enrolment was removed). */
        | 'unavailable'
        | 'error';
    };

export interface Biometrics extends Capability {
  getAvailability(): Promise<BiometricAvailability>;
  /**
   * Show the system prompt. Resolves (never rejects) for a cancel, a failed match or a native
   * error; on web it rejects with `PlatformUnavailableError`.
   */
  authenticate(options: BiometricPromptOptions): Promise<BiometricResult>;
}
