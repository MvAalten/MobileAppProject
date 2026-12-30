// The preference module must not load the device platform. This mock throws if anything requires it,
// so importing the module below fails the suite if a device import comes back.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

import { getWeightUnitPreference, setWeightUnitPreference } from '@/workouts/units-preference';
import { displayWeight, kgToLbs } from '@/workouts/units';

describe('device-free workout modules', () => {
  it('units, units-preference and errors load without the device platform', () => {
    expect(typeof getWeightUnitPreference).toBe('function');
    expect(typeof setWeightUnitPreference).toBe('function');
    expect(kgToLbs(100)).toBe(220.46);
    expect(displayWeight(100, 'kg')).toBe(100);
  });
});
