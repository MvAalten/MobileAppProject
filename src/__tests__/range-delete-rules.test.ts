import {
  rangeScopeText,
  checkRange,
  dayInRange,
  dayNumber,
  emptyCounts,
  isRangeDay,
  localDayOf,
  phraseMatches,
  RANGE_CONFIRM_PHRASE,
  RANGE_MAX_SPAN_DAYS,
  rangeConfirmText,
  rangeIsEmpty,
  rangeResultText,
} from '@/range-delete/rules';

const BOTH = { workouts: true, diary: true } as const;

describe('range dates', () => {
  it.each(['2026-01-01', '2026-12-31', '2028-02-29', '2000-02-29'])('accepts the real day %s', (day) => {
    expect(isRangeDay(day)).toBe(true);
  });

  it.each<[unknown, string]>([
    ['2026-02-31', 'a day past the end of the month'],
    ['2026-02-29', 'a day of a year that is not a leap year'],
    ['2026-13-01', 'a month past 12'],
    ['2026-00-10', 'month 0'],
    ['2026-01-00', 'day 0'],
    ['2026-1-01', 'a month with one digit'],
    ['26-01-01', 'a two digit year'],
    ['2026/01/01', 'a slash separator'],
    ['2026-01-01T00:00', 'a timestamp instead of a day'],
    [' 2026-01-01', 'a leading space'],
    ['', 'an empty string'],
    [null, 'null'],
    [20260101, 'a number'],
  ])('refuses %j (%s)', (value) => {
    expect(isRangeDay(value)).toBe(false);
  });

  it('refuses a from date that is not a real day, with a message that names From', () => {
    const result = checkRange('2026-02-31', '2026-03-01', BOTH);
    expect(result).toEqual({ ok: false, message: 'From must be a real date in the form YYYY-MM-DD.' });
  });

  it('refuses a to date that is not a real day, with a message that names To', () => {
    const result = checkRange('2026-03-01', '2026-02-30', BOTH);
    expect(result).toEqual({ ok: false, message: 'To must be a real date in the form YYYY-MM-DD.' });
  });

  it('refuses from after to', () => {
    const result = checkRange('2026-03-02', '2026-03-01', BOTH);
    expect(result).toEqual({ ok: false, message: 'From must be the same day or before To.' });
  });

  it('accepts from equal to (a one-day range)', () => {
    const result = checkRange('2026-03-01', '2026-03-01', BOTH);
    expect(result.ok).toBe(true);
  });
});

describe('range span', () => {
  it('sets the maximum span to 365 days apart (366 calendar days inclusive)', () => {
    expect(RANGE_MAX_SPAN_DAYS).toBe(365);
  });

  it('accepts exactly 366 calendar days, which covers a leap year', () => {
    // 2028 is a leap year: 2028-01-01 to 2028-12-31 is 366 days inclusive.
    expect(checkRange('2028-01-01', '2028-12-31', BOTH).ok).toBe(true);
  });

  it('refuses one calendar day more than the span', () => {
    const result = checkRange('2026-01-01', '2027-01-02', BOTH);
    expect(result).toEqual({
      ok: false,
      message: 'A range can cover at most one year (366 days). Pick a shorter range.',
    });
  });

  it('counts days across month and year ends exactly', () => {
    expect(dayNumber('2027-01-01') - dayNumber('2026-12-31')).toBe(1);
    expect(dayNumber('2028-03-01') - dayNumber('2028-02-28')).toBe(2);
    expect(dayNumber('2026-03-01') - dayNumber('2026-02-28')).toBe(1);
  });
});

describe('range kinds', () => {
  it('refuses a range with neither workouts nor food diary chosen', () => {
    const result = checkRange('2026-01-01', '2026-01-31', { workouts: false, diary: false });
    expect(result).toEqual({ ok: false, message: 'Choose workouts, food diary entries, or both.' });
  });

  it('accepts workouts only, diary only, and both', () => {
    expect(checkRange('2026-01-01', '2026-01-31', { workouts: true, diary: false })).toMatchObject({
      ok: true,
      kinds: { workouts: true, diary: false },
    });
    expect(checkRange('2026-01-01', '2026-01-31', { workouts: false, diary: true })).toMatchObject({
      ok: true,
      kinds: { workouts: false, diary: true },
    });
    expect(checkRange('2026-01-01', '2026-01-31', BOTH).ok).toBe(true);
  });
});

describe('range boundaries by local day', () => {
  // Timestamps are built from local parts, so these rules hold in any time zone.
  const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
  const range = { from: '2026-03-01', to: '2026-03-31' };

  it('puts the first minute of the from day in the range', () => {
    expect(dayInRange(localDayOf(at(2026, 3, 1, 0, 0)), range)).toBe(true);
  });

  it('puts the last minute of the to day in the range', () => {
    expect(dayInRange(localDayOf(new Date(2026, 2, 31, 23, 59).toISOString()), range)).toBe(true);
  });

  it('leaves out the last minute of the day before from', () => {
    expect(dayInRange(localDayOf(new Date(2026, 1, 28, 23, 59).toISOString()), range)).toBe(false);
  });

  it('leaves out the first minute of the day after to', () => {
    expect(dayInRange(localDayOf(new Date(2026, 3, 1, 0, 0).toISOString()), range)).toBe(false);
  });

  it('gives a one-day range exactly that day', () => {
    const one = { from: '2026-03-15', to: '2026-03-15' };
    expect(dayInRange(localDayOf(at(2026, 3, 15, 0, 0)), one)).toBe(true);
    expect(dayInRange(localDayOf(at(2026, 3, 14, 23, 59)), one)).toBe(false);
    expect(dayInRange(localDayOf(at(2026, 3, 16, 0, 0)), one)).toBe(false);
  });

  it('never matches a timestamp that does not parse, or a missing day', () => {
    expect(localDayOf('not a time')).toBeNull();
    expect(dayInRange(null, range)).toBe(false);
  });
});

describe('confirmation phrase', () => {
  it('is DELETE IN RANGE', () => {
    expect(RANGE_CONFIRM_PHRASE).toBe('DELETE IN RANGE');
  });

  it('matches only the exact phrase', () => {
    expect(phraseMatches('DELETE IN RANGE')).toBe(true);
  });

  it.each<[unknown, string]>([
    ['delete in range', 'lower case'],
    ['DELETE IN RANGE ', 'a trailing space'],
    [' DELETE IN RANGE', 'a leading space'],
    ['DELETE', 'the wipe phrase alone'],
    ['DELETE  IN RANGE', 'two spaces'],
    ['', 'an empty string'],
    [undefined, 'nothing typed'],
    [null, 'null'],
  ])('refuses %j (%s)', (typed) => {
    expect(phraseMatches(typed)).toBe(false);
  });
});

describe('preview and result text', () => {
  const range = { from: '2026-01-01', to: '2026-01-31' };

  it('names the counts, both ends of the range, the kept open workouts and that it cannot be undone', () => {
    const text = rangeConfirmText(range, {
      workouts: 2,
      exerciseEntries: 5,
      sets: 14,
      diaryEntries: 3,
      openWorkoutsKept: 1,
    });
    expect(text).toBe(
      'This deletes 2 workouts (5 exercises and 14 sets) and 3 food diary entries from 2026-01-01 to 2026-01-31. 1 open workout is kept. This cannot be undone.',
    );
  });

  it('uses singular forms for one of each', () => {
    const text = rangeConfirmText(range, {
      workouts: 1,
      exerciseEntries: 1,
      sets: 1,
      diaryEntries: 1,
      openWorkoutsKept: 0,
    });
    expect(text).toBe(
      'This deletes 1 workout (1 exercise and 1 set) and 1 food diary entry from 2026-01-01 to 2026-01-31. This cannot be undone.',
    );
  });

  it('leaves out a kind with zero rows', () => {
    const text = rangeConfirmText(range, { ...emptyCounts(), workouts: 2, exerciseEntries: 2, sets: 4 });
    expect(text).toBe('This deletes 2 workouts (2 exercises and 4 sets) from 2026-01-01 to 2026-01-31. This cannot be undone.');
  });

  it('says there is nothing to delete, and keeps an open workout, when the range is empty', () => {
    expect(rangeConfirmText(range, { ...emptyCounts(), openWorkoutsKept: 1 })).toBe(
      'Nothing to delete from 2026-01-01 to 2026-01-31. 1 open workout is kept.',
    );
    expect(rangeIsEmpty(emptyCounts())).toBe(true);
  });

  it('reports the counts actually deleted in the result', () => {
    expect(
      rangeResultText(range, { ...emptyCounts(), workouts: 1, exerciseEntries: 2, sets: 3, diaryEntries: 4 }),
    ).toBe('Deleted 1 workout (2 exercises and 3 sets) and 4 food diary entries from 2026-01-01 to 2026-01-31.');
  });

  it('says plainly when nothing was deleted, and names a kept open workout', () => {
    expect(rangeResultText(range, { ...emptyCounts(), openWorkoutsKept: 2 })).toBe(
      'Nothing was deleted from 2026-01-01 to 2026-01-31. 2 open workouts were kept.',
    );
  });
});

describe('rangeScopeText', () => {
  it('names only the kinds ticked', () => {
    expect(rangeScopeText({ workouts: true, diary: true })).toMatch(/^Deletes finished workouts and food diary entries in the range/);
    expect(rangeScopeText({ workouts: true, diary: false })).toMatch(/^Deletes finished workouts whose start day/);
    expect(rangeScopeText({ workouts: false, diary: true })).toMatch(/^Deletes food diary entries whose day/);
    expect(rangeScopeText({ workouts: false, diary: false })).toBe('Choose workouts, food diary entries, or both.');
  });

  it('does not mention the other kind', () => {
    expect(rangeScopeText({ workouts: true, diary: false })).not.toMatch(/food diary/);
    expect(rangeScopeText({ workouts: false, diary: true })).not.toMatch(/workouts/);
  });
});
