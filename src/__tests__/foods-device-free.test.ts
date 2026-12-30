import { createCustomFood, CustomFoodInputError, listCustomFoods } from '@/food/custom-foods';

// The custom food module must not load the device platform. jest.mock is hoisted above the import,
// so this mock throws if the module pulls the platform in, and the suite fails at import time.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free food module');
});

describe('device-free custom foods', () => {
  it('custom-foods loads without the device platform, and its functions and errors exist', () => {
    expect(typeof createCustomFood).toBe('function');
    expect(typeof listCustomFoods).toBe('function');
    expect(new CustomFoodInputError('x').name).toBe('CustomFoodInputError');
  });
});
