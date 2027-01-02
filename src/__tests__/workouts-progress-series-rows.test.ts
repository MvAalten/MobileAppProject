// The progress view model must not load the device platform. This mock throws if anything requires it.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

import { seriesRows } from '@/workouts/progress-view-model';

describe('seriesRows', () => {
  it('leaves out a workout with no weighted set (volume 0) instead of showing "0 kg"', () => {
    const rows = seriesRows(
      [
        { workoutId: 'wrk-a', date: '2026-12-01T10:00:00.000Z', value: 0 },
        { workoutId: 'wrk-b', date: '2026-12-02T10:00:00.000Z', value: 1250 },
      ],
      'kg',
      'volume',
    );
    expect(rows.map((row) => row.key)).toEqual(['wrk-b']);
    expect(rows[0].percent).toBe(100);
  });

  it('labels volume as weight lifted, not as a plain weight', () => {
    const rows = seriesRows([{ workoutId: 'wrk-b', date: '2026-12-02T10:00:00.000Z', value: 1250 }], 'kg', 'volume');
    expect(rows[0].value).toBe('1250 kg lifted');
  });

  it('keeps the plain weight label for best 1RM and top weight', () => {
    const rows = seriesRows([{ workoutId: 'wrk-b', date: '2026-12-02T10:00:00.000Z', value: 100 }], 'kg', 'best1Rm');
    expect(rows[0].value).toBe('100 kg');
  });
});
