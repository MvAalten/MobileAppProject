/** Android GPS: not implemented yet (GPS tickets). Every method throws `NotImplementedError`. */
import { notImplemented } from './common';
import type { Location } from './location';

export const location: Location = {
  support: 'not-implemented',
  getPermission: notImplemented('location', 'getPermission'),
  requestPermission: notImplemented('location', 'requestPermission'),
  getCurrentFix: notImplemented('location', 'getCurrentFix'),
  watchFixes: notImplemented('location', 'watchFixes'),
};
