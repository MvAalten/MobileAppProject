/**
 * Android cryptography: random bytes from expo-crypto, PBKDF2 from the local `modules/pbkdf2`
 * Expo module. Only `src/platform/` may import that module (ESLint, like the Expo device
 * modules).
 */
import { getRandomBytesAsync } from 'expo-crypto';
import { Platform } from 'react-native';

import Pbkdf2 from '../../modules/pbkdf2';

import { PlatformUnavailableError } from './common';
import type { DeviceCrypto } from './crypto';

const pbkdf2Available = Platform.OS === 'android' && Pbkdf2?.isAvailable === true;
/** For the error message, such as `android 25`. */
const PLATFORM_NAME = `${Platform.OS} ${Platform.Version}`;

export const deviceCrypto: DeviceCrypto = {
  support: 'available',
  pbkdf2Available,
  // The async variant never falls back to Math.random, unlike `getRandomBytes` in dev.
  randomBytes: (count) => getRandomBytesAsync(count),
  pbkdf2Sha256(password, saltHex, iterations, keyBytes) {
    if (!Pbkdf2 || !pbkdf2Available) {
      return Promise.reject(
        new PlatformUnavailableError('crypto', 'pbkdf2Sha256', PLATFORM_NAME),
      );
    }
    return Pbkdf2.deriveSha256Async(password, saltHex, iterations, keyBytes);
  },
};
