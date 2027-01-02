import {
  checkGoalInput,
  checkGramsInput,
  dayFromDate,
  entryKcalText,
  goalText,
  shiftDay,
  statusSentence,
  totalText,
} from '@/food/food-day-view-model';

// The view model is device-free: this mock throws if it pulls the platform in, failing the suite at import.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free food view model');
});

const status = (totalKcal: number | null, goalKcal: number | null, differenceKcal: number | null) => ({
  totalKcal,
  goalKcal,
  differenceKcal,
});

describe('statusSentence', () => {
  it('says how many kcal under the goal', () => {
    expect(statusSentence(status(1880, 2000, 120))).toBe('120 kcal under goal');
  });

  it('says how many kcal over the goal (negative difference)', () => {
    expect(statusSentence(status(2040, 2000, -40))).toBe('40 kcal over goal');
  });

  it('rounds to whole kcal and says on goal at zero', () => {
    expect(statusSentence(status(1999.6, 2000, 0.4))).toBe('On goal.');
    expect(statusSentence(status(1900.4, 2000, 99.6))).toBe('100 kcal under goal');
  });

  it('with no goal, says so', () => {
    expect(statusSentence(status(1000, null, null))).toBe('No calorie goal set.');
  });

  it('with an unknown total, does not compare (never treats it as zero)', () => {
    expect(statusSentence(status(null, 2000, null))).toBe('Total not known, so the day is not compared with the goal.');
  });
});

describe('totals and entries shown honestly', () => {
  it('shows an unknown total as not known, not zero', () => {
    expect(totalText(null)).toBe('Total not known: an entry has no kcal value.');
    expect(totalText(0)).toBe('Total: 0 kcal');
    expect(totalText(1234.5)).toBe('Total: 1234.5 kcal');
  });

  it('shows a missing entry kcal as not given', () => {
    expect(entryKcalText(null)).toBe('kcal not given');
    expect(entryKcalText(250)).toBe('250 kcal');
  });

  it('names the goal or its absence', () => {
    expect(goalText(null)).toBe('No calorie goal set');
    expect(goalText(2000)).toBe('Goal: 2000 kcal');
  });
});

describe('day navigation', () => {
  it('moves by calendar days across month and year ends and leap days', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('refuses a day that does not exist', () => {
    expect(() => shiftDay('2026-02-31', 1)).toThrow();
  });

  it('gives the local calendar day of a date', () => {
    expect(dayFromDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(dayFromDate(new Date(2026, 11, 31, 0, 1))).toBe('2026-12-31');
  });
});

describe('goal input', () => {
  it('accepts a whole number from 500 to 10000', () => {
    expect(checkGoalInput(' 2000 ')).toEqual({ ok: true, value: 2000 });
    expect(checkGoalInput('500')).toEqual({ ok: true, value: 500 });
    expect(checkGoalInput('10000')).toEqual({ ok: true, value: 10000 });
  });

  it('refuses empty, out of range and non-whole values', () => {
    expect(checkGoalInput('').ok).toBe(false);
    expect(checkGoalInput('499').ok).toBe(false);
    expect(checkGoalInput('10001').ok).toBe(false);
    expect(checkGoalInput('2000.5').ok).toBe(false);
    expect(checkGoalInput('abc').ok).toBe(false);
  });
});

describe('grams input', () => {
  it('accepts 1 to 5000 with at most one decimal, comma allowed', () => {
    expect(checkGramsInput('150')).toEqual({ ok: true, value: 150 });
    expect(checkGramsInput('42,5')).toEqual({ ok: true, value: 42.5 });
    expect(checkGramsInput('1')).toEqual({ ok: true, value: 1 });
    expect(checkGramsInput('5000')).toEqual({ ok: true, value: 5000 });
  });

  it('refuses zero, above the maximum, two decimals and text', () => {
    expect(checkGramsInput('0').ok).toBe(false);
    expect(checkGramsInput('5000.1').ok).toBe(false);
    expect(checkGramsInput('1.25')).toEqual({ ok: false, message: 'Grams may have at most 1 decimal.' });
    expect(checkGramsInput('').ok).toBe(false);
    expect(checkGramsInput('12g').ok).toBe(false);
  });
});
