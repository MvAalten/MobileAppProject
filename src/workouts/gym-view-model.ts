/**
 * Pure view-model rules for the Gym workout screen: how a set is shown, how totals are counted,
 * how the form's text is turned into a `SetInput`, and which values the next set starts from.
 *
 * Device-free: this file imports only types from the logging modules and the pure unit rules, so
 * it never loads the platform layer. Writes and reads happen in the hook (`use-workout-logger.ts`).
 */
import type { Exercise } from '@/exercises/library';
import type { Prefill } from './history';
import type { LoggedExercise, LoggedSet, SetInput, SetType, WorkoutSummary } from './logging';
import { displayWeight, type WeightUnit } from './units';

export const SET_TYPE_LABELS: Record<SetType, string> = {
  normal: 'Normal',
  warmup: 'Warm-up',
  dropset: 'Drop set',
  failure: 'To failure',
  bodyweight: 'Bodyweight',
  timed: 'Timed',
  amrap: 'AMRAP',
};

/** The same shape as the set rules in `logging.ts` (`SET_RULES`); passed in so this file needs no runtime import. */
export type FieldPresence = 'required' | 'optional' | 'forbidden';
export type SetFieldRule = { reps: FieldPresence; weight: FieldPresence; duration: FieldPresence };

/** The form's text and choices, before it is checked. Numbers are still strings here. */
export type SetDraft = {
  setType: SetType;
  weight: string;
  unit: WeightUnit;
  reps: string;
  durationSeconds: string;
};

export type DraftResult = { ok: true; input: SetInput } | { ok: false; message: string };

const DECIMAL_TEXT = /^\d+(?:[.,]\d+)?$/;
const WHOLE_TEXT = /^\d+$/;

export function emptyDraft(unit: WeightUnit): SetDraft {
  return { setType: 'normal', weight: '', unit, reps: '', durationSeconds: '' };
}

/** The form values of a set that was just saved or that is the last one in an exercise. */
export function draftFromSet(
  set: Pick<LoggedSet, 'setType' | 'reps' | 'enteredWeight' | 'enteredUnit' | 'durationSeconds'>,
  unit: WeightUnit,
): SetDraft {
  return {
    setType: set.setType,
    weight: set.enteredWeight === null ? '' : String(set.enteredWeight),
    unit: set.enteredUnit ?? unit,
    reps: set.reps === null ? '' : String(set.reps),
    durationSeconds: set.durationSeconds === null ? '' : String(set.durationSeconds),
  };
}

/** The form values suggested from an earlier workout (`prefillForNextSet`). */
export function draftFromPrefill(prefill: Prefill, unit: WeightUnit): SetDraft {
  return {
    setType: prefill.setType,
    weight: prefill.enteredWeight === null ? '' : String(prefill.enteredWeight),
    unit: prefill.enteredUnit ?? unit,
    reps: prefill.reps === null ? '' : String(prefill.reps),
    durationSeconds: '',
  };
}

/**
 * The form values for the next set of an exercise entry. When the entry already has sets, the next
 * set starts from its last set. Otherwise it starts from the history suggestion, or empty.
 */
export function nextDraft(
  lastSetInEntry: LoggedSet | undefined,
  historySuggestion: Prefill | null,
  unit: WeightUnit,
): SetDraft {
  if (lastSetInEntry) return draftFromSet(lastSetInEntry, unit);
  if (historySuggestion) return draftFromPrefill(historySuggestion, unit);
  return emptyDraft(unit);
}

/**
 * Turns the form into the `SetInput` that `validateSet` checks. Fields the set type does not take
 * are dropped. Empty optional fields become null. Text that is not a number is refused here with a
 * message; the range and the required-field rules are checked later by `validateSet`.
 */
export function draftToSetInput(draft: SetDraft, rule: SetFieldRule): DraftResult {
  const weightText = draft.weight.trim();
  const repsText = draft.reps.trim();
  const durationText = draft.durationSeconds.trim();

  if (weightText !== '' && !DECIMAL_TEXT.test(weightText)) {
    return { ok: false, message: 'Weight must be a number, such as 62.5.' };
  }
  if (repsText !== '' && !WHOLE_TEXT.test(repsText)) {
    return { ok: false, message: 'Reps must be a whole number.' };
  }
  if (durationText !== '' && !WHOLE_TEXT.test(durationText)) {
    return { ok: false, message: 'Duration must be a whole number of seconds.' };
  }

  const weight = weightText === '' ? null : Number(weightText.replace(',', '.'));
  const hasWeight = rule.weight !== 'forbidden' && weight !== null;
  return {
    ok: true,
    input: {
      setType: draft.setType,
      weight: hasWeight ? weight : null,
      unit: hasWeight ? draft.unit : null,
      reps: rule.reps === 'forbidden' || repsText === '' ? null : Number(repsText),
      durationSeconds: rule.duration === 'forbidden' || durationText === '' ? null : Number(durationText),
    },
  };
}

export type WorkoutTotals = {
  exerciseCount: number;
  setCount: number;
  /** Sum of weight × reps in kg over the sets that have both, warm-ups left out. */
  volumeKg: number;
};

export function workoutTotals(exercises: readonly LoggedExercise[]): WorkoutTotals {
  let setCount = 0;
  let volumeKg = 0;
  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      setCount += 1;
      if (set.setType !== 'warmup' && set.weightKg !== null && set.reps !== null) {
        volumeKg += set.weightKg * set.reps;
      }
    }
  }
  return {
    exerciseCount: exercises.length,
    setCount,
    volumeKg: Math.round(volumeKg * 100) / 100,
  };
}

/** The volume in the chosen unit, for example "1250 kg" or "2756.85 lbs". */
export function formatVolume(volumeKg: number, unit: WeightUnit): string {
  return `${displayWeight(volumeKg, unit)} ${unit}`;
}

/**
 * The weight number for a set in the chosen unit. When the chosen unit is the unit the user entered,
 * the entered value is shown as typed: kg rounds lbs to 0.01 kg for storage, and converting back
 * would show 135 lbs as 134.99. Otherwise the stored kg is converted for display.
 */
function weightText(set: LoggedSet, unit: WeightUnit): number {
  if (set.enteredWeight !== null && set.enteredUnit === unit) return set.enteredWeight;
  return displayWeight(set.weightKg ?? 0, unit);
}

/** One line for a logged set, such as "62.5 kg × 8" or "Drop set: 40 kg × 10". */
export function formatSetLine(set: LoggedSet, unit: WeightUnit): string {
  const parts: string[] = [];
  if (set.weightKg !== null) parts.push(`${weightText(set, unit)} ${unit}`);
  if (set.reps !== null) parts.push(set.weightKg !== null ? `× ${set.reps}` : `${set.reps} reps`);
  if (set.durationSeconds !== null) parts.push(`${set.durationSeconds} s`);
  const body = parts.length > 0 ? parts.join(' ') : SET_TYPE_LABELS[set.setType];
  return set.setType === 'normal' || parts.length === 0 ? body : `${SET_TYPE_LABELS[set.setType]}: ${body}`;
}

/** The id of the open workout (no finish time), or null. `listWorkouts` returns newest first. */
export function findOpenWorkoutId(workouts: readonly WorkoutSummary[]): string | null {
  return workouts.find((workout) => workout.finishedAt === null)?.id ?? null;
}

/** Exercises whose name contains the query (case-insensitive), at most `limit`. */
export function filterExercises(exercises: readonly Exercise[], query: string, limit = 50): Exercise[] {
  const term = query.trim().toLowerCase();
  const matches = term === '' ? exercises : exercises.filter((exercise) => exercise.name.toLowerCase().includes(term));
  return matches.slice(0, limit);
}
