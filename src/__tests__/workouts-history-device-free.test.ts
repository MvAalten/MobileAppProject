// The history and edit modules must not load the device platform. This mock throws if anything
// requires it, so importing the modules below fails the suite if a device import comes back.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

import { listWorkoutHistory } from '@/workouts/workout-list';
import { editWorkout } from '@/workouts/workout-edit';
import { validateNote } from '@/workouts/notes';
import { WorkoutNotFoundError } from '@/workouts/errors';

describe('device-free history and edit modules', () => {
  it('load without the device platform and work on the note rules', () => {
    expect(typeof listWorkoutHistory).toBe('function');
    expect(typeof editWorkout).toBe('function');
    expect(validateNote('  ok  ')).toBe('ok');
    expect(new WorkoutNotFoundError('wrk-1').name).toBe('WorkoutNotFoundError');
  });
});
