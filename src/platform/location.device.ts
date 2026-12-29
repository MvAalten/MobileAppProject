/**
 * Android GPS: not implemented yet (GPS tickets).
 * Every method rejects with `NotImplementedError`.
 */
import { notImplemented } from './common';
import type { GpsLocation } from './location';

export const location: GpsLocation = {
  support: 'not-implemented',
  getPermission: notImplemented('location', 'getPermission'),
  requestPermission: notImplemented('location', 'requestPermission'),
  getCurrentFix: notImplemented('location', 'getCurrentFix'),
  watchFixes: notImplemented('location', 'watchFixes'),
};
