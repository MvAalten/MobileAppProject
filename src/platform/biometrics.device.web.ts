/** Web has no biometric prompt. Every method rejects with `PlatformUnavailableError`. */
import type { Biometrics } from './biometrics';
import { unavailable } from './common';

export const biometrics: Biometrics = {
  support: 'unavailable',
  getAvailability: unavailable('biometrics', 'getAvailability'),
  authenticate: unavailable('biometrics', 'authenticate'),
};
