/**
 * Biometrics for the app lock: fingerprint/face through the system prompt, with the device
 * PIN/pattern as an optional fallback. The app's own PIN is not part of this capability.
 *
 * Status: not implemented yet. `biometrics.device.ts` rejects with `NotImplementedError`; the app
 * lock ticket fills it in. Web (`biometrics.device.web.ts`) rejects.
 *
 * Planned library (a plan, not a decision; the app lock ticket decides):
 * `expo-local-authentication` (MIT). On Android it uses AndroidX `BiometricPrompt`
 * (`androidx.biometric`, Apache-2.0, part of AOSP Jetpack): open source, no Google Play
 * services, no network. `androidx.biometric` is already in the app through
 * expo-secure-store. The app lock ticket must take `USE_BIOMETRIC` out of
 * `android.blockedPermissions` in app.json (ticket 4 blocked it) and keep `USE_FINGERPRINT`
 * blocked if the minimum SDK allows. The database key stays independent of biometrics.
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
   * Show the system prompt. Once implemented, resolves (never rejects) for a cancel or a failed
   * match; while `support` is not `available` it rejects (`NotImplementedError` or
   * `PlatformUnavailableError`).
   */
  authenticate(options: BiometricPromptOptions): Promise<BiometricResult>;
}
