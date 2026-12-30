/**
 * Cryptography the device does better than JavaScript: random bytes from the platform CSPRNG
 * and PBKDF2-HMAC-SHA256 for the app lock's PIN hash.
 *
 * Libraries: `expo-crypto` (MIT, in use since ticket 4) for the random bytes (Android
 * `java.security.SecureRandom`), and the local Expo module `modules/pbkdf2` (our own code) for
 * PBKDF2. It wraps Android's `javax.crypto` `PBKDF2WithHmacSHA256` (Android 8.0+, AOSP) and runs
 * on a background thread. A pure-JS PBKDF2 on Hermes was about 40 times too slow (see
 * docs/decisions.md, "Ticket: app lock").
 *
 * Implementations: `crypto.device.ts` (Android) and `crypto.device.web.ts` (web: rejects with
 * `PlatformUnavailableError`).
 */
import type { Capability } from './common';

export interface DeviceCrypto extends Capability {
  /**
   * True if `pbkdf2Sha256` works on this device: Android 8.0 (API 26) or newer. False on
   * Android 7, on iOS (no native code yet) and on web.
   */
  readonly pbkdf2Available: boolean;
  /** `count` bytes from the platform CSPRNG. Never falls back to `Math.random`. */
  randomBytes(count: number): Promise<Uint8Array>;
  /**
   * PBKDF2-HMAC-SHA256 of `password` (UTF-8) with a hex salt, as lowercase hex of `keyBytes`
   * bytes. Rejects with `PlatformUnavailableError` where `pbkdf2Available` is false.
   */
  pbkdf2Sha256(password: string, saltHex: string, iterations: number, keyBytes: number): Promise<string>;
}
