jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

import { formatRecordLine, formatWeight, seriesRows } from '@/workouts/progress-view-model';

describe('progress view model, lbs display', () => {
  it('converts every displayed weight to lbs and labels it lbs', () => {
    expect(formatWeight(20, 'lbs')).toBe('44.09 lbs');
    const line = formatRecordLine(
      'bestEstimated1Rm',
      {
        value: 120,
        setId: 's',
        workoutId: 'w',
        startedAt: new Date(2026, 5, 1, 8).toISOString(),
        reps: 4,
        weightKg: 100,
      },
      'lbs',
    );
    expect(line?.value).toBe('264.55 lbs');
    expect(line?.detail).toBe('220.46 lbs × 4 · 2026-06-01');
    expect(seriesRows([{ workoutId: 'w', date: new Date(2026, 5, 1, 8).toISOString(), value: 50 }], 'lbs')[0]?.value).toBe(
      '110.23 lbs',
    );
  });
});
