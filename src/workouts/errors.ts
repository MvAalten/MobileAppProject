/**
 * Errors shared by the workout modules. This file imports nothing, so a module that only needs an
 * error class does not pull in the device platform.
 */

export class WorkoutInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkoutInputError';
  }
}

/** Thrown when a workout id does not exist. Lives here so device-free modules can throw it. */
export class WorkoutNotFoundError extends Error {
  constructor(id: string) {
    super(`No workout with id ${id}.`);
    this.name = 'WorkoutNotFoundError';
  }
}
