import { Vibration } from 'react-native';

import { NotImplementedError, PlatformUnavailableError } from '@/platform/common';
import { vibration as deviceVibration } from '@/platform/vibration.device';
import { vibration as webVibration } from '@/platform/vibration.device.web';

describe('vibration capability', () => {
  it('is available on the device and calls React Native Vibration once per call', async () => {
    const spy = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
    expect(deviceVibration.support).toBe('available');
    await deviceVibration.vibrate();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(400);
    spy.mockRestore();
  });

  it('is unavailable on web and rejects with PlatformUnavailableError', async () => {
    expect(webVibration.support).toBe('unavailable');
    const error = await webVibration.vibrate().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlatformUnavailableError);
    expect(error).not.toBeInstanceOf(NotImplementedError);
    expect(error).toMatchObject({ capability: 'vibration', method: 'vibrate', platform: 'web' });
  });

  it('device and web export the same names', () => {
    expect(Object.keys(webVibration).sort()).toEqual(Object.keys(deviceVibration).sort());
  });
});
