/**
 * Vibration: one short pulse, used when a rest timer runs out. Nothing else in the app vibrates.
 *
 * Library: React Native's built-in `Vibration` API (part of `react-native`, no new dependency).
 * It needs the `VIBRATE` permission, which React Native's Android manifest already declares. It
 * has no network access and no sound.
 *
 * Implementations: `vibration.device.ts` (Android and iOS) and `vibration.device.web.ts` (web:
 * rejects with `PlatformUnavailableError`).
 */
import type { Capability } from './common';

export interface Vibrator extends Capability {
  /** One pulse of about 400 ms. Resolves once the pulse has been requested. */
  vibrate(): Promise<void>;
}
