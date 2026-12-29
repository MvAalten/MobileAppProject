/**
 * Android biometrics on expo-local-authentication (AndroidX BiometricPrompt). Only Class 3
 * ("strong") biometrics, such as a fingerprint, count: a weak (Class 2) face unlock reports
 * `not-enrolled`.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

import type { BiometricAvailability, BiometricResult, Biometrics } from './biometrics';

/**
 * Below Android 9 (API 28) androidx.biometric falls back to FingerprintManager, which needs
 * USE_FINGERPRINT. That permission stays blocked in app.json, so biometrics are off there.
 */
const MIN_BIOMETRIC_API = 28;

async function getAvailability(): Promise<BiometricAvailability> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < MIN_BIOMETRIC_API) return 'no-hardware';
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  if (level === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) return 'available';
  return (await LocalAuthentication.hasHardwareAsync()) ? 'not-enrolled' : 'no-hardware';
}

function toResult(error: string): BiometricResult {
  switch (error) {
    case 'user_cancel':
    case 'system_cancel':
    case 'app_cancel':
    case 'user_fallback':
      return { ok: false, reason: 'cancelled' };
    case 'lockout':
      return { ok: false, reason: 'lockout' };
    case 'not_enrolled':
    case 'not_available':
    case 'passcode_not_set':
      return { ok: false, reason: 'unavailable' };
    default:
      return { ok: false, reason: 'error' };
  }
}

export const biometrics: Biometrics = {
  support: 'available',
  getAvailability,
  async authenticate({ title, cancelLabel = 'Cancel', allowDeviceCredential = false }) {
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: title,
        // androidx.biometric needs a negative button when the device fallback is off.
        cancelLabel,
        disableDeviceFallback: !allowDeviceCredential,
        biometricsSecurityLevel: 'strong',
        requireConfirmation: false,
      });
      return result.success ? { ok: true } : toResult(result.error);
    } catch {
      return { ok: false, reason: 'error' };
    }
  },
};
