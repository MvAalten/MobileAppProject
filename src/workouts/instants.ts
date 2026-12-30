/**
 * ISO timestamps as instants, for the workout history list and the workout edit. Imports only the
 * error class, so it does not pull in the device platform.
 *
 * A value must look like an ISO timestamp with a date, a time and a `Z` or `±hh:mm` offset. The
 * calendar date must exist (2026-02-31 is refused; `Date` would roll it over). The value is returned
 * in the `toISOString()` form, so the same instant always gives the same text.
 */
import { WorkoutInputError } from './errors';

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** Returns `value` as an instant in `toISOString()` form. Throws `WorkoutInputError` otherwise. */
export function toIsoInstant(value: unknown, field: string): string {
  if (typeof value !== 'string' || !ISO_TIMESTAMP.test(value)) {
    throw new WorkoutInputError(`${field} must be an ISO timestamp.`);
  }
  const ms = new Date(value).getTime();
  // Date rolls 2026-02-31 over to 2026-03-03, so check that the calendar date survives unchanged.
  const [year, month, day] = value.slice(0, 10).split('-').map(Number) as [number, number, number];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(ms) || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    throw new WorkoutInputError(`${field} must be an ISO timestamp.`);
  }
  return new Date(ms).toISOString();
}
