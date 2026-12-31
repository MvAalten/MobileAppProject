/** One pulse through React Native's `Vibration` API. The duration is ignored on iOS. */
import { Vibration } from 'react-native';

import type { Vibrator } from './vibration';

/** Length of the single pulse in milliseconds. */
export const VIBRATION_PULSE_MS = 400;

export const vibration: Vibrator = {
  support: 'available',
  vibrate: async () => {
    Vibration.vibrate(VIBRATION_PULSE_MS);
  },
};
