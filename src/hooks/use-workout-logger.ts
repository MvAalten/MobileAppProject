/**
 * Holds the Gym screen's workout state and runs its reads and writes: start or resume the open
 * workout, add an exercise, log one set (one write per set), finish the workout, and keep the
 * weight-unit preference. The rules that can be pure live in `workouts/gym-view-model.ts`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import { listExercises, type Exercise } from '@/exercises';
import { acquireWriteGate, releaseWriteGate } from '@/hooks/workout-write-gate';
import { prefillForNextSet } from '@/workouts/history';
import { clearSuperset, setSuperset } from '@/workouts/supersets';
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
  /** True while a start, add, save or finish is running. Controls disable on this. */
  busy: boolean;
  startOrResume: () => Promise<void>;
  /** Reads the open workout again (used after a copy starts a new one). */
  reload: () => Promise<void>;
  addExercise: (exerciseId: string) => Promise<void>;
  /** The form values to start the next set of this entry with, or null if the read failed. */
  draftForEntry: (entry: LoggedExercise) => Promise<SetDraft | null>;
  /** Saves one set. Returns the values to start the next set with, or null if nothing was saved. */
  saveSet: (entryId: string, draft: SetDraft, rule: SetFieldRule) => Promise<SetDraft | null>;
  /** Resolves true when the workout was finished. */
  finish: () => Promise<boolean>;
  changeUnit: (unit: WeightUnit) => Promise<void>;
  /**
   * Groups the given entries (in workout order) into a new superset. Resolves true only when the
   * write succeeded; a refusal sets `error` with the data layer's message and resolves false.
   */
  groupSuperset: (workoutExerciseIds: string[]) => Promise<boolean>;
  /** Removes a superset group. Resolves true only when the write succeeded. */
  ungroupSuperset: (group: number) => Promise<boolean>;
};

export function useWorkoutLogger(): WorkoutLogger {
  const [ready, setReady] = useState(false);
  const [workout, setWorkout] = useState<Workout | null>(null);
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [library, setLibrary] = useState<Exercise[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [restSignal, setRestSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  /**
   * Single-flight: a second start, add, save or finish that begins while one is running returns
   * null without touching the database. This stops double taps from writing twice.
   */
  const once = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    if (busyRef.current || !acquireWriteGate()) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      busyRef.current = false;
      releaseWriteGate();
      setBusy(false);
    }
  }, []);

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
    await once(() =>
      attempt(async (sql) => {
        const id = findOpenWorkoutId(await listWorkouts(sql)) ?? (await startWorkout(sql));
        setWorkout(await getWorkout(sql, id));
      }),
    );
  }, [attempt, once]);

  const reload = useCallback(async () => {
    await once(() =>
      attempt(async (sql) => {
        const open = findOpenWorkoutId(await listWorkouts(sql));
        setWorkout(open === null ? null : await getWorkout(sql, open));
      }),
    );
  }, [attempt, once]);

  const addExercise = useCallback(
    async (exerciseId: string) => {
      if (!workout) return;
      const workoutId = workout.id;
      await once(() =>
        attempt(async (sql) => {
          await addExerciseToWorkout(sql, workoutId, exerciseId);
          setWorkout(await getWorkout(sql, workoutId));
        }),
      );
    },
    [attempt, once, workout],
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
      return once(async () => {
        // Validate, then one write. Failure before the write leaves the database unchanged.
        const checked = draftToSetInput(draft, rule);
        if (!checked.ok) {
          setError(checked.message);
          return null;
        }
        const values = validateSet(checked.input);
        const saved = await attempt(async (sql) => {
          await logSet(sql, entryId, checked.input);
          return true;
        });
        if (!saved) return null;
        // The set is saved. A failed refresh must not be reported as a failed save.
        setRestSignal((count) => count + 1);
        setError(null);
        try {
          const sql = (await getDatabase()).connection;
          setWorkout(await getWorkout(sql, workoutId));
        } catch {
          setError('Set saved. The screen could not refresh; reopen the workout to see it.');
        }
        return draftFromSet(values, unit);
      });
    },
    [attempt, once, unit, workout],
  );

  const finish = useCallback(async (): Promise<boolean> => {
    if (!workout) return false;
    const workoutId = workout.id;
    const done = await once(() =>
      attempt(async (sql) => {
        await finishWorkout(sql, workoutId);
        return true;
      }),
    );
    if (done) setWorkout(null);
    return done === true;
  }, [attempt, once, workout]);

  const changeUnit = useCallback(
    async (next: WeightUnit) => {
      const previous = unit;
      setUnit(next);
      const saved = await attempt(async (sql) => {
        await setWeightUnitPreference(sql, next);
        return true;
      });
      // Show the stored unit: if the save failed, go back to what is stored.
      if (!saved) setUnit(previous);
    },
    [attempt, unit],
  );

  /**
   * One grouping write, then a refresh, both inside the same gated step. A refused write shows its
   * message and returns false. A saved write returns true even if the refresh fails; the refresh
   * failure then says the grouping was saved, so it is never shown as a failed save.
   */
  const writeGrouping = useCallback(
    async (write: (sql: Connection) => Promise<void>, savedText: string): Promise<boolean> => {
      if (!workout) return false;
      const workoutId = workout.id;
      const result = await once(async () => {
        setError(null);
        let sql: Connection;
        try {
          sql = (await getDatabase()).connection;
          await write(sql);
        } catch (caught) {
          setError(messageOf(caught));
          return false;
        }
        try {
          const open = findOpenWorkoutId(await listWorkouts(sql));
          setWorkout(open === null ? null : await getWorkout(sql, open));
        } catch {
          setError(savedText);
        }
        return true;
      });
      return result === true;
    },
    [once, workout],
  );

  const groupSuperset = useCallback(
    (workoutExerciseIds: string[]): Promise<boolean> => {
      if (!workout) return Promise.resolve(false);
      const workoutId = workout.id;
      return writeGrouping(
        (sql) => setSuperset(sql, workoutId, workoutExerciseIds).then(() => undefined),
        'Grouping saved. The screen could not refresh; reopen the workout to see it.',
      );
    },
    [workout, writeGrouping],
  );

  const ungroupSuperset = useCallback(
    (group: number): Promise<boolean> => {
      if (!workout) return Promise.resolve(false);
      const workoutId = workout.id;
      return writeGrouping(
        (sql) => clearSuperset(sql, workoutId, group).then(() => undefined),
        'Ungrouping saved. The screen could not refresh; reopen the workout to see it.',
      );
    },
    [workout, writeGrouping],
  );

  return {
    ready,
    workout,
    unit,
    library,
    error,
    restSignal,
    busy,
    startOrResume,
    reload,
    addExercise,
    draftForEntry,
    saveSet,
    finish,
    changeUnit,
    groupSuperset,
    ungroupSuperset,
  };
}
