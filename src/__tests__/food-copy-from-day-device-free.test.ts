import {
  canCopy,
  copySelectedEntries,
  copySummaryText,
  defaultSourceDay,
  sourceDayProblem,
} from '@/food/copy-from-day-view-model';

// The copy-from-day rules must not load the device platform. jest.mock is hoisted above the import, so
// this throws at import time if the module pulls the platform in.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free food module');
});

describe('device-free copy from day', () => {
  it('loads without the device platform and its functions exist', () => {
    expect(typeof copySelectedEntries).toBe('function');
    expect(defaultSourceDay('2026-03-01')).toBe('2026-02-28');
    expect(sourceDayProblem('2026-03-01', '2026-03-01')).not.toBeNull();
    expect(canCopy('2026-02-28', '2026-03-01', 1, false)).toBe(true);
    expect(copySummaryText(2, '2026-03-01')).toBe('Copied 2 entries to 2026-03-01.');
  });
});
