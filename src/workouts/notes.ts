/**
 * Note rules shared by the workout modules. This file imports only errors.ts, so a module that
 * validates a note does not pull in the device platform.
 */
import { WorkoutInputError } from './errors';

export const NOTE_MAX_LENGTH = 500;

/** Trims a note and checks it: at most 500 characters (code points). Empty means no note. */
export function validateNote(note: unknown): string | null {
  if (note === undefined || note === null) return null;
  if (typeof note !== 'string') throw new WorkoutInputError('Note must be text.');
  const trimmed = note.trim();
  if (trimmed === '') return null;
  // SQLite's length() stops at a NUL, so a note with one would fail the table's CHECK with a raw error.
  if (trimmed.includes('\u0000')) throw new WorkoutInputError('Note must not contain control characters.');
  if ([...trimmed].length > NOTE_MAX_LENGTH) {
    throw new WorkoutInputError(`Note must be at most ${NOTE_MAX_LENGTH} characters.`);
  }
  return trimmed;
}
