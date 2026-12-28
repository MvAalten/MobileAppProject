/** Web: no camera scanning. Every method rejects with `PlatformUnavailableError`. */
import type { Camera } from './camera';
import { unavailable } from './common';

export const camera: Camera = {
  support: 'unavailable',
  getPermission: unavailable('camera', 'getPermission'),
  requestPermission: unavailable('camera', 'requestPermission'),
  capturePhoto: unavailable('camera', 'capturePhoto'),
  decodeBarcodes: unavailable('camera', 'decodeBarcodes'),
};
