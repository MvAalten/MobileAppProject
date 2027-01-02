// The progress view model must not load the device platform. This mock throws if anything requires it.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

import {
  barPercents,
  formatRecordLine,
  formatSeriesValue,
  formatWeight,
  hasNoRecords,
  noSeriesText,
  NO_WORKING_SETS_TEXT,
  progressDate,
  progressMetricLabel,
  RECORD_ROWS,
  seriesRows,
} from '@/workouts/progress-view-model';
import type { PersonalRecord, PersonalRecords } from '@/workouts/records';

const NONE: PersonalRecords = { heaviest: null, mostReps: null, bestEstimated1Rm: null };

function record(overrides: Partial<PersonalRecord>): PersonalRecord {
  return {
    value: 100,
    setId: 'set-1',
    workoutId: 'wrk-1',
    startedAt: new Date(2026, 2, 1, 10, 5).toISOString(),
    reps: 5,
    weightKg: 100,
    ...overrides,
  };
}

describe('progress view model', () => {
  it('loads without the device platform', () => {
    expect(progressMetricLabel('best1Rm')).toBe('Best 1RM');
    expect(RECORD_ROWS.map((row) => row.key)).toEqual(['heaviest', 'mostReps', 'bestEstimated1Rm']);
  });

  it('labels each metric', () => {
    expect(progressMetricLabel('topWeight')).toBe('Top weight');
    expect(progressMetricLabel('volume')).toBe('Volume');
  });

  it('shows weights in kg as stored and in lbs converted for display only', () => {
    expect(formatWeight(62.5, 'kg')).toBe('62.5 kg');
    expect(formatWeight(100, 'lbs')).toBe('220.46 lbs');
    expect(formatSeriesValue(1250, 'kg')).toBe('1250 kg');
  });

  it('formats the local calendar date and keeps raw text that does not parse', () => {
    expect(progressDate(new Date(2026, 2, 1, 23, 59).toISOString())).toBe('2026-03-01');
    expect(progressDate('not a date')).toBe('not a date');
  });

  it('formats a record line with its set and date, and reps without weight', () => {
    expect(formatRecordLine('heaviest', record({ value: 100, weightKg: 100, reps: 5 }), 'kg')).toEqual({
      value: '100 kg',
      detail: '100 kg × 5 · 2026-03-01',
    });
    expect(formatRecordLine('mostReps', record({ value: 12, weightKg: null, reps: 12 }), 'kg')).toEqual({
      value: '12 reps',
      detail: '12 reps · 2026-03-01',
    });
    expect(formatRecordLine('heaviest', null, 'kg')).toBeNull();
  });

  it('reports when an exercise has no record at all', () => {
    expect(hasNoRecords(NONE)).toBe(true);
    expect(hasNoRecords({ ...NONE, mostReps: record({ value: 8 }) })).toBe(false);
    expect(NO_WORKING_SETS_TEXT).toMatch(/No working sets logged/);
  });

  it('gives a plain empty text for each metric', () => {
    expect(noSeriesText('best1Rm')).toMatch(/1RM/);
    expect(noSeriesText('topWeight')).toMatch(/weighted/);
    expect(noSeriesText('volume')).toMatch(/volume/);
  });

  it('scales bars to the largest value, keeps small values visible and zero at zero', () => {
    expect(barPercents([50, 100, 0])).toEqual([50, 100, 0]);
    expect(barPercents([1, 1000])).toEqual([1, 100]);
    expect(barPercents([0, 0])).toEqual([0, 0]);
    expect(barPercents([-5, 10])).toEqual([0, 100]);
    expect(barPercents([])).toEqual([]);
  });

  it('builds series rows with date, value and bar width', () => {
    const rows = seriesRows(
      [
        { workoutId: 'a', date: new Date(2026, 0, 5, 9).toISOString(), value: 80 },
        { workoutId: 'b', date: new Date(2026, 0, 12, 9).toISOString(), value: 100 },
      ],
      'kg',
    );
    expect(rows).toEqual([
      { key: 'a', date: '2026-01-05', value: '80 kg', percent: 80 },
      { key: 'b', date: '2026-01-12', value: '100 kg', percent: 100 },
    ]);
  });
});
