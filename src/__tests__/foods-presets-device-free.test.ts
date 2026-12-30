import { createPreset, logPreset, MealPresetInputError } from '@/food/presets';

// The presets module must not load the device platform. jest.mock is hoisted above the import, so this
// mock throws if the module pulls the platform in, and the suite fails at import time.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free meal preset module');
});

describe('device-free meal presets', () => {
  it('presets loads without the device platform, and its functions and errors exist', () => {
    expect(typeof createPreset).toBe('function');
    expect(typeof logPreset).toBe('function');
    expect(new MealPresetInputError('x').name).toBe('MealPresetInputError');
  });
});
