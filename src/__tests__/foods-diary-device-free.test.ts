import { DiaryInputError, listDay, logFood } from '@/food/diary';

// The diary must not load the device platform. jest.mock is hoisted above the import, so this mock
// throws if the module pulls the platform in, and the suite fails at import time.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free diary module');
});

describe('device-free food diary', () => {
  it('diary loads without the device platform, and its functions and errors exist', () => {
    expect(typeof logFood).toBe('function');
    expect(typeof listDay).toBe('function');
    expect(new DiaryInputError('x').name).toBe('DiaryInputError');
  });
});
