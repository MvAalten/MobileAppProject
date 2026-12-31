/** Web has no vibration here. Every method rejects with `PlatformUnavailableError`. */
import { unavailable } from './common';
import type { Vibrator } from './vibration';

export const vibration: Vibrator = {
  support: 'unavailable',
  vibrate: unavailable('vibration', 'vibrate'),
};
