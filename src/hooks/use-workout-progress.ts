/**
 * Holds the Progress screen's state: the exercise library (non-archived, read once), the chosen
 * exercise and metric, and the reads for their personal records and progress series. Read-only: this
 * hook never writes to the database. Pure rules are in `workouts/progress-view-model.ts`.
 *
 * One read runs at a time. If the chosen exercise or metric changes while a read runs, the running read
 * finishes but its result is dropped, and one more read runs for the latest choice. So the screen never
 * shows records or a series for an exercise other than the one picked.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import { listExercises, type Exercise } from '@/exercises/library';
import { getPersonalRecords, getProgressSeries, type PersonalRecords, type ProgressMetric, type ProgressPoint } from '@/workouts/records';
import { getWeightUnitPreference } from '@/workouts/units-preference';
import type { WeightUnit } from '@/workouts/units';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

/** The records and series of one exercise and metric. Shown only when it matches the current choice. */
export type ProgressResult = {
  exerciseId: string;
  metric: ProgressMetric;
  records: PersonalRecords;
  series: ProgressPoint[];
};

export type WorkoutProgress = {
  /** False until the library and the unit preference have been read. */
  ready: boolean;
  library: Exercise[];
  unit: WeightUnit;
  query: string;
  setQuery: (value: string) => void;
  exerciseId: string | null;
  metric: ProgressMetric;
  /** The records and series for the current choice, or null while they load or after an error. */
  result: ProgressResult | null;
  /** The message from the last failed read, or null. */
  error: string | null;
  /** True while a read is running. */
  busy: boolean;
  selectExercise: (exerciseId: string) => void;
  /** Back to the exercise list. */
  clearExercise: () => void;
  selectMetric: (metric: ProgressMetric) => void;
};

type Choice = { exerciseId: string; metric: ProgressMetric };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was changed.';
}

export function useWorkoutProgress(): WorkoutProgress {
  const [ready, setReady] = useState(false);
  const [library, setLibrary] = useState<Exercise[]>([]);
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState<Choice | null>(null);
  const [metric, setMetric] = useState<ProgressMetric>('best1Rm');
  const [result, setResult] = useState<ProgressResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** The latest choice. A read compares against it to decide whether its result is still wanted. */
  const wantedRef = useRef<Choice | null>(null);
  /** The metric stays chosen when the exercise is cleared and another one is picked. */
  const metricRef = useRef<ProgressMetric>('best1Rm');
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Runs reads until the result matches the latest choice. Never runs two at once. */
  const pump = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(true);
    try {
      for (;;) {
        const want = wantedRef.current;
        if (want === null) break;
        let sql: Connection;
        try {
          sql = (await getDatabase()).connection;
          const [records, series] = await Promise.all([
            getPersonalRecords(sql, want.exerciseId),
            getProgressSeries(sql, want.exerciseId, { metric: want.metric }),
          ]);
          if (!mountedRef.current) return;
          if (wantedRef.current !== want) continue;
          setResult({ exerciseId: want.exerciseId, metric: want.metric, records, series });
          setError(null);
        } catch (caught) {
          if (!mountedRef.current) return;
          if (wantedRef.current !== want) continue;
          setResult(null);
          setError(messageOf(caught));
        }
        break;
      }
    } finally {
      runningRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const sql = (await getDatabase()).connection;
        const [exercises, preferred] = await Promise.all([listExercises(sql), getWeightUnitPreference(sql)]);
        if (!active) return;
        setLibrary(exercises);
        setUnit(preferred);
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

  const selectExercise = useCallback(
    (exerciseId: string) => {
      const chosen = metricRef.current;
      wantedRef.current = { exerciseId, metric: chosen };
      setChoice({ exerciseId, metric: chosen });
      setResult(null);
      setError(null);
      void pump();
    },
    [pump],
  );

  const clearExercise = useCallback(() => {
    wantedRef.current = null;
    setChoice(null);
    setResult(null);
    setError(null);
  }, []);

  const selectMetric = useCallback(
    (metric: ProgressMetric) => {
      metricRef.current = metric;
      setMetric(metric);
      const exerciseId = wantedRef.current?.exerciseId;
      if (exerciseId === undefined) return;
      wantedRef.current = { exerciseId, metric };
      setChoice({ exerciseId, metric });
      setResult(null);
      setError(null);
      void pump();
    },
    [pump],
  );

  // A result is only returned when it belongs to the current choice; otherwise the screen shows loading.
  const matches =
    choice !== null && result !== null && result.exerciseId === choice.exerciseId && result.metric === choice.metric;
  const current = matches ? result : null;

  return {
    ready,
    library,
    unit,
    query,
    setQuery,
    exerciseId: choice?.exerciseId ?? null,
    metric,
    result: current,
    error,
    busy,
    selectExercise,
    clearExercise,
    selectMetric,
  };
}
