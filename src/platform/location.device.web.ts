/** Web: no GPS recording. Every method rejects with `PlatformUnavailableError`. */
import { unavailable } from './common';
import type { GpsLocation } from './location';

export const location: GpsLocation = {
  support: 'unavailable',
  getPermission: unavailable('location', 'getPermission'),
  requestPermission: unavailable('location', 'requestPermission'),
  getCurrentFix: unavailable('location', 'getCurrentFix'),
  watchFixes: unavailable('location', 'watchFixes'),
};
