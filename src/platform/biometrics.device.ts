/**
 * Android biometrics: not implemented yet (app lock ticket).
 * Every method rejects with `NotImplementedError`.
 */
import type { Biometrics } from './biometrics';
import { notImplemented } from './common';

export const biometrics: Biometrics = {
  support: 'not-implemented',
  getAvailability: notImplemented('biometrics', 'getAvailability'),
  authenticate: notImplemented('biometrics', 'authenticate'),
};
