/**
 * Android camera: not implemented yet (scanner tickets).
 * Every method rejects with `NotImplementedError`.
 */
import type { Camera } from './camera';
import { notImplemented } from './common';

export const camera: Camera = {
  support: 'not-implemented',
  getPermission: notImplemented('camera', 'getPermission'),
  requestPermission: notImplemented('camera', 'requestPermission'),
  capturePhoto: notImplemented('camera', 'capturePhoto'),
  decodeBarcodes: notImplemented('camera', 'decodeBarcodes'),
};
