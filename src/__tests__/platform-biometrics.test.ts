/**
 * The Android biometrics capability (expo-local-authentication) against a mocked module. The
 * mock is reached with `jest.requireMock`: only src/platform/ may import device modules.
 */
import { biometrics } from '@/platform/biometrics.device';
import { biometrics as webBiometrics } from '@/platform/biometrics.device.web';
import { PlatformUnavailableError } from '@/platform/common';

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(),
  hasHardwareAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

const LocalAuth = jest.requireMock<Record<string, jest.Mock>>('expo-local-authentication');

/** `Platform.OS` and `Platform.Version` as the implementation reads them, per test. */
let platform = { OS: 'android', Version: 36 };
const { Platform } = jest.requireActual('react-native');
Object.defineProperty(Platform, 'OS', { get: () => platform.OS, configurable: true });
Object.defineProperty(Platform, 'Version', { get: () => platform.Version, configurable: true });

beforeEach(() => {
  platform = { OS: 'android', Version: 36 };
  LocalAuth.getEnrolledLevelAsync.mockReset().mockResolvedValue(3);
  LocalAuth.hasHardwareAsync.mockReset().mockResolvedValue(true);
  LocalAuth.authenticateAsync.mockReset().mockResolvedValue({ success: true });
});

describe('availability', () => {
  it('is available on Android', () => {
    expect(biometrics.support).toBe('available');
  });

  it('is available with a strong biometric enrolled', async () => {
    expect(await biometrics.getAvailability()).toBe('available');
  });

  it('counts a weak-only enrolment as not enrolled', async () => {
    LocalAuth.getEnrolledLevelAsync.mockResolvedValueOnce(2);
    expect(await biometrics.getAvailability()).toBe('not-enrolled');
  });

  it('reports no hardware', async () => {
    LocalAuth.getEnrolledLevelAsync.mockResolvedValueOnce(1);
    LocalAuth.hasHardwareAsync.mockResolvedValueOnce(false);
    expect(await biometrics.getAvailability()).toBe('no-hardware');
  });

  it('is off below Android 9, where it would need the blocked USE_FINGERPRINT', async () => {
    platform = { OS: 'android', Version: 27 };
    expect(await biometrics.getAvailability()).toBe('no-hardware');
    expect(LocalAuth.getEnrolledLevelAsync).not.toHaveBeenCalled();
    platform = { OS: 'android', Version: 28 };
    expect(await biometrics.getAvailability()).toBe('available');
  });

  it('is off on iOS (not built yet)', async () => {
    platform = { OS: 'ios', Version: 18 };
    expect(await biometrics.getAvailability()).toBe('no-hardware');
  });
});

describe('prompt', () => {
  it('asks for a strong biometric with no device-credential fallback by default', async () => {
    expect(await biometrics.authenticate({ title: 'Unlock', cancelLabel: 'Use PIN' })).toEqual({ ok: true });
    expect(LocalAuth.authenticateAsync).toHaveBeenCalledWith({
      promptMessage: 'Unlock',
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
      biometricsSecurityLevel: 'strong',
      requireConfirmation: false,
    });
  });

  it('allows the device credential only when asked, and has a default cancel label', async () => {
    await biometrics.authenticate({ title: 'Confirm', allowDeviceCredential: true });
    expect(LocalAuth.authenticateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ cancelLabel: 'Cancel', disableDeviceFallback: false }),
    );
  });

  it.each([
    ['user_cancel', 'cancelled'],
    ['system_cancel', 'cancelled'],
    ['app_cancel', 'cancelled'],
    ['user_fallback', 'cancelled'],
    ['lockout', 'lockout'],
    ['not_enrolled', 'unavailable'],
    ['not_available', 'unavailable'],
    ['passcode_not_set', 'unavailable'],
    ['timeout', 'error'],
    ['unknown', 'error'],
  ])('maps %s to %s', async (error, reason) => {
    LocalAuth.authenticateAsync.mockResolvedValueOnce({ success: false, error });
    expect(await biometrics.authenticate({ title: 't', cancelLabel: 'c' })).toEqual({ ok: false, reason });
  });

  it('turns a thrown error into a result', async () => {
    LocalAuth.authenticateAsync.mockRejectedValueOnce(new Error('no activity'));
    expect(await biometrics.authenticate({ title: 't', cancelLabel: 'c' })).toEqual({ ok: false, reason: 'error' });
  });
});

describe('web', () => {
  it('is unavailable and rejects', async () => {
    expect(webBiometrics.support).toBe('unavailable');
    await expect(webBiometrics.getAvailability()).rejects.toBeInstanceOf(PlatformUnavailableError);
    await expect(webBiometrics.authenticate({ title: 't' })).rejects.toBeInstanceOf(PlatformUnavailableError);
  });
});
