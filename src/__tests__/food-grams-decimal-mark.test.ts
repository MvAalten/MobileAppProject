// The food view model must not load the device platform. This mock throws if anything requires it.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free food module');
});

import { checkGramsInput } from '@/food/food-day-view-model';

describe('grams decimal mark', () => {
  it('refuses a thousands separator instead of reading 1,000 as 1', () => {
    expect(checkGramsInput('1,000')).toEqual({ ok: false, message: 'Grams may have at most 1 decimal.' });
    expect(checkGramsInput('2,500').ok).toBe(false);
  });

  it('accepts one decimal mark, comma or dot, with one digit after it', () => {
    expect(checkGramsInput('42,5')).toEqual({ ok: true, value: 42.5 });
    expect(checkGramsInput('42.5')).toEqual({ ok: true, value: 42.5 });
    expect(checkGramsInput('150')).toEqual({ ok: true, value: 150 });
  });
});
