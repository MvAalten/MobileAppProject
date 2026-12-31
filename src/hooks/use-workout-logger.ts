/**
 * Holds the Gym screen's workout state and runs its reads and writes: start or resume the open
 * workout, add an exercise, log one set (one write per set), finish the workout, and keep the
 * weight-unit preference. The rules that can be pure live in `workouts/gym-view-model.ts`.
 */
import { useCallback, useEffect, useState } from 'react';

import { getDatabase } from '@/db';
import { listExercises, type Exercise } from '@/exercises';
import { prefillForNextSet } from '@/workouts/history';
import {
  addExerciseToWorkout,
  finishWorkout,
  getWorkout,
  listWorkouts,
  logSet,
  startWorkout,
  validateSet,
  type LoggedExercise,
  type Workout,
} from '@/workouts/logging';
import {
  draftFromSet,
  draftToSetInput,
  findOpenWorkoutId,
  nextDraft,
  type SetDraft,
  type SetFieldRule,
} from '@/workouts/gym-view-model';
import { getWeightUnitPreference, setWeightUnitPreference } from '@/workouts/units-preference';
import type { WeightUnit } from '@/workouts/units';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was changed.';
}

export type WorkoutLogger = {
  /** False until the open workout (if any) and the library have been read. */
  ready: boolean;
  workout: Workout | null;
  unit: WeightUnit;
  library: Exercise[];
  /** The message from the last failed action, or null. */
  error: string | null;
  /** Counts up after each saved set. The rest timer starts when it changes. */
  restSignal: number;
  startOrResume: () => Promise<void>;
  addExercise: (exerciseId: string) => Promise<void>;
  /** The form values to start the next set of this entry with, or null if the read failed. */
  draftForEntry: (entry: LoggedExercise) => Promise<SetDraft | null>;
  /** Saves one set. Returns the values to start the next set with, or null if nothing was saved. */
  saveSet: (entryId: string, draft: SetDraft, rule: SetFieldRule) => Promise<SetDraft | null>;
  finish: () => Promise<void>;
  changeUnit: (unit: WeightUnit) => Promise<void>;
};

export function useWorkoutLogger(): WorkoutLogger {
  const [ready, setReady] = useState(false);
  const [workout, setWorkout] = useState<Workout | null>(null);
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [library, setLibrary] = useState<Exercise[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [restSignal, setRestSignal] = useState(0);

  /** Runs one action on the app connection. A failure is shown as `error`; the result is null then. */
  const attempt = useCallback(async <T,>(work: (sql: Connection) => Promise<T>): Promise<T | null> => {
    setError(null);
    try {
      return await work((await getDatabase()).connection);
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const sql = (await getDatabase()).connection;
        const [preferred, exercises, open] = await Promise.all([
          getWeightUnitPreference(sql),
          listExercises(sql),
          listWorkouts(sql).then(findOpenWorkoutId),
        ]);
        const current = open === null ? null : await getWorkout(sql, open);
        if (!active) return;
        setUnit(preferred);
        setLibrary(exercises);
        setWorkout(current);
      } catch (caught) {
        if (active) setError(messageOf(caught));
      } finally {
        if (active) setReady(true);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const startOrResume = useCallback(async () => {
    await attempt(async (sql) => {
      const id = findOpenWorkoutId(await listWorkouts(sql)) ?? (await startWorkout(sql));
      setWorkout(await getWorkout(sql, id));
    });
  }, [attempt]);

  const addExercise = useCallback(
    async (exerciseId: string) => {
      if (!workout) return;
      const workoutId = workout.id;
      await attempt(async (sql) => {
        await addExerciseToWorkout(sql, workoutId, exerciseId);
        setWorkout(await getWorkout(sql, workoutId));
      });
    },
    [attempt, workout],
  );

  const draftForEntry = useCallback(
    async (entry: LoggedExercise) => {
      if (!workout) return null;
      const workoutId = workout.id;
      const last = entry.sets[entry.sets.length - 1];
      return attempt(async (sql) => {
        const suggestion = last ? null : await prefillForNextSet(sql, entry.exerciseId, { excludeWorkoutId: workoutId });
        return nextDraft(last, suggestion, unit);
      });
    },
    [attempt, unit, workout],
  );

  const saveSet = useCallback(
    async (entryId: string, draft: SetDraft, rule: SetFieldRule) => {
      if (!workout) return null;
      const workoutId = workout.id;
      return attempt(async (sql) => {
        const checked = draftToSetInput(draft, rule);
        if (!checked.ok) throw new Error(checked.message);
        const values = validateSet(checked.input);
        await logSet(sql, entryId, checked.input);
        setWorkout(await getWorkout(sql, workoutId));
        setRestSignal((count) => count + 1);
        return draftFromSet(values, unit);
      });
    },
    [attempt, unit, workout],
  );

  const finish = useCallback(async () => {
    if (!workout) return;
    const workoutId = workout.id;
    const done = await attempt(async (sql) => {
      await finishWorkout(sql, workoutId);
      return true;
    });
    if (done) setWorkout(null);
  }, [attempt, workout]);

  const changeUnit = useCallback(
    async (next: WeightUnit) => {
      setUnit(next);
      await attempt((sql) => setWeightUnitPreference(sql, next));
    },
    [attempt],
  );

  return {
    ready,
    workout,
    unit,
    library,
    error,
    restSignal,
    startOrResume,
    addExercise,
    draftForEntry,
    saveSet,
    finish,
    changeUnit,
  };
}
