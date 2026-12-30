// The delete module must not load the device platform. This mock throws if anything requires it,
// so importing the module below fails the suite if a device import comes back.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

import { deleteWorkout } from '@/workouts/workout-delete';
import { WorkoutInputError, WorkoutNotFoundError } from '@/workouts/errors';

describe('device-free workout delete', () => {
  it('workout-delete and errors load without the device platform', () => {
    expect(typeof deleteWorkout).toBe('function');
    expect(new WorkoutInputError('x').name).toBe('WorkoutInputError');
    expect(new WorkoutNotFoundError('x').name).toBe('WorkoutNotFoundError');
  });
});
