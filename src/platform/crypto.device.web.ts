/** Web has no native PBKDF2 here and the app lock is off. Every method rejects. */
import { unavailable } from './common';
import type { DeviceCrypto } from './crypto';

export const deviceCrypto: DeviceCrypto = {
  support: 'unavailable',
  pbkdf2Available: false,
  randomBytes: unavailable('crypto', 'randomBytes'),
  pbkdf2Sha256: unavailable('crypto', 'pbkdf2Sha256'),
};
