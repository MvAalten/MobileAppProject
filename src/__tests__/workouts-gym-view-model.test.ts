// The Gym view model is device-free. This mock throws if anything loads the device platform.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by the Gym view model');
});

import {
  draftFromSet,
  draftToSetInput,
  emptyDraft,
  filterExercises,
  findOpenWorkoutId,
  formatSetLine,
  formatVolume,
  nextDraft,
  workoutTotals,
  type SetDraft,
  type SetFieldRule,
} from '@/workouts/gym-view-model';
import type { LoggedExercise, LoggedSet } from '@/workouts/logging';
import type { Prefill } from '@/workouts/history';
import type { Exercise } from '@/exercises/library';

const WEIGHT_AND_REPS: SetFieldRule = { reps: 'required', weight: 'required', duration: 'forbidden' };
const TIMED: SetFieldRule = { reps: 'forbidden', weight: 'optional', duration: 'required' };
const BODYWEIGHT: SetFieldRule = { reps: 'required', weight: 'optional', duration: 'forbidden' };

function set(overrides: Partial<LoggedSet> = {}): LoggedSet {
  return {
    id: 'wrs-1',
    position: 0,
    setType: 'normal',
    reps: 8,
    weightKg: 62.5,
    enteredWeight: 62.5,
    enteredUnit: 'kg',
    durationSeconds: null,
    completedAt: '2026-01-01T10:00:00.000Z',
    createdAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

function draft(overrides: Partial<SetDraft> = {}): SetDraft {
  return { ...emptyDraft('kg'), ...overrides };
}

function entry(sets: LoggedSet[]): LoggedExercise {
  return {
    id: 'wrx-1',
    position: 0,
    exerciseId: 'ex-bench',
    name: 'Bench press',
    archived: false,
    supersetGroup: null,
    sets,
  };
}

describe('draftToSetInput', () => {
  it('turns a comma decimal and text numbers into the values validateSet takes', () => {
    const result = draftToSetInput(draft({ weight: '62,5', reps: '8', unit: 'kg' }), WEIGHT_AND_REPS);
    expect(result).toEqual({
      ok: true,
      input: { setType: 'normal', weight: 62.5, unit: 'kg', reps: 8, durationSeconds: null },
    });
  });

  it('keeps the unit the user chose when the weight is in lbs', () => {
    const result = draftToSetInput(draft({ weight: '135', reps: '5', unit: 'lbs' }), WEIGHT_AND_REPS);
    expect(result.ok && result.input.unit).toBe('lbs');
    expect(result.ok && result.input.weight).toBe(135);
  });

  it('drops the fields the set type does not take', () => {
    const result = draftToSetInput(
      draft({ setType: 'timed', weight: '20', unit: 'kg', reps: '10', durationSeconds: '60' }),
      TIMED,
    );
    expect(result).toEqual({
      ok: true,
      input: { setType: 'timed', weight: 20, unit: 'kg', reps: null, durationSeconds: 60 },
    });
  });

  it('gives null weight and unit for an empty optional weight', () => {
    const result = draftToSetInput(
      draft({ setType: 'bodyweight', weight: '', unit: 'lbs', reps: '12' }),
      BODYWEIGHT,
    );
    expect(result).toEqual({
      ok: true,
      input: { setType: 'bodyweight', weight: null, unit: null, reps: 12, durationSeconds: null },
    });
  });

  it('leaves an empty required field as null, for validateSet to refuse', () => {
    const result = draftToSetInput(draft({ weight: '60', reps: '' }), WEIGHT_AND_REPS);
    expect(result.ok && result.input.reps).toBeNull();
  });

  it.each([
    ['weight', { weight: 'heavy' }, 'Weight must be a number'],
    ['weight with two points', { weight: '1.2.3' }, 'Weight must be a number'],
    ['reps with a decimal', { reps: '8.5' }, 'Reps must be a whole number'],
    ['reps with a minus', { reps: '-2' }, 'Reps must be a whole number'],
  ])('refuses %s that is not a number, and names the field', (_label, values, message) => {
    const result = draftToSetInput(draft({ weight: '60', reps: '8', ...values }), WEIGHT_AND_REPS);
    expect(result).toEqual({ ok: false, message: expect.stringContaining(message) });
  });

  it('refuses a duration with a decimal', () => {
    const result = draftToSetInput(draft({ setType: 'timed', durationSeconds: '30.5' }), TIMED);
    expect(result).toEqual({ ok: false, message: 'Duration must be a whole number of seconds.' });
  });
});

describe('next set values', () => {
  it('starts the next set from the last set in the same entry, not from history', () => {
    const history: Prefill = { setType: 'normal', reps: 5, enteredWeight: 100, enteredUnit: 'kg' };
    const last = set({ setType: 'failure', reps: 6, enteredWeight: 60, enteredUnit: 'lbs' });
    expect(nextDraft(last, history, 'kg')).toEqual({
      setType: 'failure',
      weight: '60',
      unit: 'lbs',
      reps: '6',
      durationSeconds: '',
    });
  });

  it('uses the history suggestion when the entry has no sets yet', () => {
    const history: Prefill = { setType: 'amrap', reps: 10, enteredWeight: 40, enteredUnit: 'kg' };
    expect(nextDraft(undefined, history, 'lbs')).toEqual({
      setType: 'amrap',
      weight: '40',
      unit: 'kg',
      reps: '10',
      durationSeconds: '',
    });
  });

  it('is empty, in the preferred unit, when there is no sets and no history', () => {
    expect(nextDraft(undefined, null, 'lbs')).toEqual(emptyDraft('lbs'));
  });

  it('falls back to the preferred unit when the saved set has no entered unit', () => {
    const bodyweight = set({ setType: 'bodyweight', weightKg: null, enteredWeight: null, enteredUnit: null });
    expect(draftFromSet(bodyweight, 'lbs')).toEqual({
      setType: 'bodyweight',
      weight: '',
      unit: 'lbs',
      reps: '8',
      durationSeconds: '',
    });
  });
});

describe('workoutTotals', () => {
  it('counts sets and sums weight times reps, leaving warm-ups and incomplete sets out of the volume', () => {
    const exercises = [
      entry([
        set({ id: 'a', setType: 'warmup', reps: 10, weightKg: 20, enteredWeight: 20 }),
        set({ id: 'b', reps: 8, weightKg: 60, enteredWeight: 60 }),
        set({ id: 'c', reps: 6, weightKg: 62.5, enteredWeight: 62.5 }),
      ]),
      entry([set({ id: 'd', setType: 'timed', reps: null, weightKg: null, enteredWeight: null, enteredUnit: null, durationSeconds: 60 })]),
    ];
    expect(workoutTotals(exercises)).toEqual({ exerciseCount: 2, setCount: 4, volumeKg: 855 });
  });

  it('is zero for a workout with no exercises', () => {
    expect(workoutTotals([])).toEqual({ exerciseCount: 0, setCount: 0, volumeKg: 0 });
  });
});

describe('formatVolume and formatSetLine', () => {
  it('shows the volume in the chosen unit', () => {
    expect(formatVolume(1000, 'kg')).toBe('1000 kg');
    expect(formatVolume(100, 'lbs')).toBe('220.46 lbs');
  });

  it('shows a working set as weight times reps in the chosen unit', () => {
    expect(formatSetLine(set(), 'kg')).toBe('62.5 kg × 8');
    expect(formatSetLine(set(), 'lbs')).toBe('137.79 lbs × 8');
  });

  it('shows an lbs set in lbs as typed, not as the kg round trip (135 lbs is stored as 61.23 kg)', () => {
    const typed = set({ weightKg: 61.23, enteredWeight: 135, enteredUnit: 'lbs', reps: 5 });
    expect(formatSetLine(typed, 'lbs')).toBe('135 lbs × 5');
    expect(formatSetLine(typed, 'kg')).toBe('61.23 kg × 5');
  });

  it('names a non-normal set type and shows reps only for bodyweight', () => {
    expect(formatSetLine(set({ setType: 'dropset', weightKg: 40, enteredWeight: 40, reps: 10 }), 'kg')).toBe(
      'Drop set: 40 kg × 10',
    );
    expect(
      formatSetLine(set({ setType: 'bodyweight', weightKg: null, enteredWeight: null, enteredUnit: null, reps: 12 }), 'kg'),
    ).toBe('Bodyweight: 12 reps');
  });

  it('shows a timed set in seconds', () => {
    const timed = set({ setType: 'timed', reps: null, weightKg: null, enteredWeight: null, enteredUnit: null, durationSeconds: 60 });
    expect(formatSetLine(timed, 'kg')).toBe('Timed: 60 s');
  });
});

describe('findOpenWorkoutId', () => {
  const summary = (id: string, finishedAt: string | null) => ({
    id,
    startedAt: '2026-01-01T10:00:00.000Z',
    finishedAt,
    note: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    exerciseCount: 0,
  });

  it('returns the first workout that is still open, newest first', () => {
    expect(findOpenWorkoutId([summary('wrk-new', '2026-01-02T00:00:00.000Z'), summary('wrk-open', null)])).toBe(
      'wrk-open',
    );
  });

  it('returns null when every workout is finished or there are none', () => {
    expect(findOpenWorkoutId([summary('wrk-1', '2026-01-02T00:00:00.000Z')])).toBeNull();
    expect(findOpenWorkoutId([])).toBeNull();
  });
});

describe('filterExercises', () => {
  const exercise = (id: string, name: string): Exercise => ({
    id,
    name,
    category: 'strength',
    primaryMuscles: [],
    secondaryMuscles: [],
    equipment: 'barbell',
    instructions: '',
    source: 'seed',
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const library = [exercise('1', 'Bench press'), exercise('2', 'Incline Bench'), exercise('3', 'Squat')];

  it('matches part of the name, ignoring case and surrounding spaces', () => {
    expect(filterExercises(library, '  BENCH ').map((e) => e.id)).toEqual(['1', '2']);
  });

  it('returns the whole list for an empty query and stops at the limit', () => {
    expect(filterExercises(library, '')).toHaveLength(3);
    expect(filterExercises(library, '', 2).map((e) => e.id)).toEqual(['1', '2']);
  });
});
