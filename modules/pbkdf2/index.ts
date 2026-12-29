/**
 * Local Expo module: PBKDF2-HMAC-SHA256 from the Android platform (`javax.crypto`
 * `PBKDF2WithHmacSHA256`, Android 8.0+). Android only; there is no iOS or web code yet.
 * Only `src/platform/crypto.device.ts` imports this (ESLint bans it elsewhere). See
 * docs/decisions.md, "Ticket: app lock".
 */
import { requireOptionalNativeModule } from 'expo';

type Pbkdf2NativeModule = {
  /** True on Android 8.0 (API 26) and newer. */
  readonly isAvailable: boolean;
  /** PBKDF2-HMAC-SHA256 of `password` (UTF-8). Salt and result are lowercase hex. */
  deriveSha256Async(password: string, saltHex: string, iterations: number, keyBytes: number): Promise<string>;
};

/** Null where the native module is not linked (web, iOS, Jest). */
export default requireOptionalNativeModule<Pbkdf2NativeModule>('Pbkdf2');
