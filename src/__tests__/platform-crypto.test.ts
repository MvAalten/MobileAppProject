/**
 * The Android crypto capability: random bytes from expo-crypto, PBKDF2 from the local
 * `modules/pbkdf2` Expo module. Both are mocked and reached with `jest.requireMock`: only
 * src/platform/ may import them.
 */
import { PlatformUnavailableError } from '@/platform/common';
import type { DeviceCrypto } from '@/platform/crypto';
import { deviceCrypto as webCrypto } from '@/platform/crypto.device.web';

jest.mock('expo-crypto', () => ({ getRandomBytesAsync: jest.fn(async (n: number) => new Uint8Array(n)) }));
jest.mock('../../modules/pbkdf2', () => ({
  __esModule: true,
  default: { isAvailable: true, deriveSha256Async: jest.fn(async () => 'ab'.repeat(32)) },
}));

let pbkdf2: { isAvailable: boolean; deriveSha256Async: jest.Mock };
let expoCrypto: { getRandomBytesAsync: jest.Mock };

let platform = { OS: 'android', Version: 36 };
function fakePlatform(Platform: object) {
  Object.defineProperty(Platform, 'OS', { get: () => platform.OS, configurable: true });
  Object.defineProperty(Platform, 'Version', { get: () => platform.Version, configurable: true });
}

/** A fresh copy of `crypto.device.ts`: `pbkdf2Available` is computed once at load. */
function load(os = 'android', version = 36, moduleAvailable = true): DeviceCrypto {
  platform = { OS: os, Version: version };
  let crypto!: DeviceCrypto;
  jest.isolateModules(() => {
    fakePlatform(jest.requireActual('react-native').Platform);
    expoCrypto = jest.requireMock('expo-crypto');
    pbkdf2 = jest.requireMock('../../modules/pbkdf2').default;
    pbkdf2.isAvailable = moduleAvailable;
    crypto = jest.requireActual('@/platform/crypto.device').deviceCrypto;
  });
  return crypto;
}

describe('crypto (Android)', () => {
  it('takes random bytes from getRandomBytesAsync', async () => {
    const crypto = load();
    expect(crypto.support).toBe('available');
    expect(await crypto.randomBytes(16)).toHaveLength(16);
    expect(expoCrypto.getRandomBytesAsync).toHaveBeenCalledWith(16);
  });

  it('runs PBKDF2 in the native module', async () => {
    const crypto = load();
    expect(crypto.pbkdf2Available).toBe(true);
    expect(await crypto.pbkdf2Sha256('1234', '00'.repeat(16), 600_000, 32)).toBe('ab'.repeat(32));
    expect(pbkdf2.deriveSha256Async).toHaveBeenCalledWith('1234', '00'.repeat(16), 600_000, 32);
  });

  it('has no PBKDF2 where the module says so (Android 7) or on iOS', async () => {
    const old = load('android', 25, false);
    expect(old.pbkdf2Available).toBe(false);
    const error = await old.pbkdf2Sha256('1234', '00', 1, 32).catch((e: unknown) => e);
    // The isolated module registry has its own copy of the error class, so check by name.
    expect(error).toMatchObject({
      name: 'PlatformUnavailableError',
      capability: 'crypto',
      method: 'pbkdf2Sha256',
      platform: 'android 25',
    });
    expect(pbkdf2.deriveSha256Async).not.toHaveBeenCalled();
    expect(load('ios', 18).pbkdf2Available).toBe(false);
  });
});

describe('crypto (web)', () => {
  it('is unavailable and rejects', async () => {
    expect(webCrypto.support).toBe('unavailable');
    expect(webCrypto.pbkdf2Available).toBe(false);
    await expect(webCrypto.randomBytes(1)).rejects.toBeInstanceOf(PlatformUnavailableError);
    await expect(webCrypto.pbkdf2Sha256('1', '00', 1, 1)).rejects.toBeInstanceOf(PlatformUnavailableError);
  });
});
