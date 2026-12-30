/**
 * `defaultAppLock` reaches the device only through `@/platform`: its own secret-store
 * service, `deviceCrypto` for salt and PBKDF2, and `biometrics` without the device-credential
 * fallback. `@/platform` is mocked here; the capabilities have their own platform-*.test.ts.
 */
import { createHash } from 'node:crypto';

jest.mock('@/platform', () => {
  const items = new Map<string, string>();
  const store = {
    support: 'available',
    items,
    getItem: jest.fn(async (name: string) => items.get(name) ?? null),
    setItem: jest.fn(async (name: string, value: string) => void items.set(name, value)),
    deleteItem: jest.fn(async (name: string) => void items.delete(name)),
  };
  return {
    store,
    createSecretStore: jest.fn(() => store),
    deviceCrypto: {
      support: 'available',
      pbkdf2Available: true,
      randomBytes: jest.fn(async (count: number) => new Uint8Array(count).fill(7)),
      pbkdf2Sha256: jest.fn(),
    },
    biometrics: {
      support: 'available',
      getAvailability: jest.fn(async () => 'available'),
      authenticate: jest.fn(async () => ({ ok: true })),
    },
  };
});

type PlatformMock = {
  store: { items: Map<string, string>; getItem: jest.Mock; setItem: jest.Mock };
  createSecretStore: jest.Mock;
  deviceCrypto: { randomBytes: jest.Mock; pbkdf2Sha256: jest.Mock };
  biometrics: { authenticate: jest.Mock };
};

const platform = jest.requireMock<PlatformMock>('@/platform');

/** PBKDF2 stand-in: real values for the 2-iteration self-test, a SHA-256 otherwise. */
platform.deviceCrypto.pbkdf2Sha256.mockImplementation(
  async (password: string, saltHex: string, iterations: number, keyBytes: number) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { pbkdf2Sync } = require('node:crypto');
    if (iterations <= 2) return pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), iterations, keyBytes, 'sha256').toString('hex');
    return createHash('sha256').update(`${password}|${saltHex}|${iterations}`).digest('hex').slice(0, keyBytes * 2);
  },
);

// eslint-disable-next-line @typescript-eslint/no-require-imports
const lock: typeof import('@/lock') = require('@/lock');

describe('defaultAppLock on the platform interface', () => {
  it('uses its own secret-store service, separate from the database key', () => {
    expect(lock.LOCK_SERVICE).toBe('app-lock');
    expect(platform.createSecretStore).toHaveBeenCalledWith({ service: 'app-lock' });
    expect(lock.isAppLockSupported).toBe(true);
  });

  it('stores the PIN record in that store, with a salt from deviceCrypto and PBKDF2 from it', async () => {
    await lock.defaultAppLock.enable('2580');
    expect(platform.deviceCrypto.randomBytes).toHaveBeenCalledWith(16);
    expect(platform.deviceCrypto.pbkdf2Sha256).toHaveBeenCalledWith('2580', '07'.repeat(16), 600_000, 32);
    expect(platform.store.items.get('pin_hash_v1')).toMatch(/^pbkdf2-sha256\$600000\$(07){16}\$/);
    expect(await lock.defaultAppLock.checkPin('2580')).toEqual({ ok: true });
  });

  it('asks for a fingerprint without the device PIN as a fallback', async () => {
    expect(await lock.defaultAppLock.setBiometrics(true)).toEqual({ ok: true });
    expect(await lock.defaultAppLock.unlockWithBiometrics()).toEqual({ ok: true });
    expect(platform.biometrics.authenticate).toHaveBeenLastCalledWith({
      title: 'Unlock with fingerprint',
      cancelLabel: 'Use PIN',
      allowDeviceCredential: false,
    });
  });
});
