/**
 * Holds the History screen's state and runs its reads and writes: one page of past workouts at a
 * time ("Load more" asks for the next offset), opening one workout, editing or deleting one set,
 * and deleting the whole workout. Writes go through the existing modules (`logging.ts` for sets,
 * `workout-delete.ts` for the workout). Rules that can be pure live in `workouts/history-view-model.ts`.
 *
 * Open workouts are listed but never changed from here: `workoutChangeBlock` refuses, in the UI and
 * again in each write. This hook never reads or writes the Gym logger's state.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import {
  deleteSet,
  getWorkout,
  updateSet,
  WorkoutNotFoundError,
  type Workout,
} from '@/workouts/logging';
import { draftToSetInput, type SetDraft, type SetFieldRule } from '@/workouts/gym-view-model';
import { HISTORY_PAGE_SIZE, mergeHistoryPage, workoutChangeBlock } from '@/workouts/history-view-model';
import { listWorkoutHistory, type WorkoutHistoryItem } from '@/workouts/workout-list';
import { deleteWorkout } from '@/workouts/workout-delete';
import { getWeightUnitPreference } from '@/workouts/units-preference';
import type { WeightUnit } from '@/workouts/units';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

const REFRESH_FAILED = 'The change was saved, but the screen could not refresh. Reopen the workout to see it.';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was changed.';
}

export type WorkoutHistory = {
  /** False until the first page (and the unit preference) has been read. */
  ready: boolean;
  items: WorkoutHistoryItem[];
  /** True when another page exists for "Load more". */
  hasMore: boolean;
  /** The workout open for viewing, or null when the list is shown. */
  detail: Workout | null;
  unit: WeightUnit;
  /** The message from the last failed action, or null. Never set after a success. */
  error: string | null;
  /** True while a read or write is running. Controls disable on this. */
  busy: boolean;
  loadMore: () => Promise<void>;
  open: (workoutId: string) => Promise<void>;
  /** Back to the list. The list is read again if a workout changed while it was open. */
  close: () => Promise<void>;
  /** Resolves true when the set was saved. */
  saveSet: (setId: string, draft: SetDraft, rule: SetFieldRule) => Promise<boolean>;
  /** Resolves true when the set was deleted. */
  removeSet: (setId: string) => Promise<boolean>;
  /** Resolves true when the workout was deleted. Only called after the user confirmed. */
  removeWorkout: () => Promise<boolean>;
};

export function useWorkoutHistory(): WorkoutHistory {
  const [ready, setReady] = useState(false);
  const [items, setItems] = useState<WorkoutHistoryItem[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [detail, setDetail] = useState<Workout | null>(null);
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  /** Set when a write changed a workout, so the list is read again when it is shown. */
  const listStaleRef = useRef(false);

  /**
   * Single-flight: a read or write that begins while another runs returns null without touching the
   * database. This stops double taps from running twice.
   */
  const once = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      busyRef.current = false;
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

  const readFirstPage = useCallback(async (sql: Connection) => {
    const page = await listWorkoutHistory(sql, { limit: HISTORY_PAGE_SIZE, offset: 0 });
    setItems(page.workouts);
    setNextOffset(page.nextOffset);
    listStaleRef.current = false;
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const sql = (await getDatabase()).connection;
        const [preferred, page] = await Promise.all([
          getWeightUnitPreference(sql),
          listWorkoutHistory(sql, { limit: HISTORY_PAGE_SIZE, offset: 0 }),
        ]);
        if (!active) return;
        setUnit(preferred);
        setItems(page.workouts);
        setNextOffset(page.nextOffset);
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

  const loadMore = useCallback(async () => {
    if (nextOffset === null) return;
    const offset = nextOffset;
    await once(() =>
      attempt(async (sql) => {
        const page = await listWorkoutHistory(sql, { limit: HISTORY_PAGE_SIZE, offset });
        setItems((current) => mergeHistoryPage(current, page.workouts));
        setNextOffset(page.nextOffset);
      }),
    );
  }, [attempt, nextOffset, once]);

  const open = useCallback(
    async (workoutId: string) => {
      await once(() =>
        attempt(async (sql) => {
          const [preferred, workout] = await Promise.all([getWeightUnitPreference(sql), getWorkout(sql, workoutId)]);
          if (!workout) throw new WorkoutNotFoundError(workoutId);
          setUnit(preferred);
          setDetail(workout);
        }),
      );
    },
    [attempt, once],
  );

  const close = useCallback(async () => {
    setDetail(null);
    setError(null);
    if (!listStaleRef.current) return;
    await once(() => attempt(readFirstPage));
  }, [attempt, once, readFirstPage]);

  /** Reads the open detail again after a write. Returns false if the refresh failed. */
  const refreshDetail = useCallback(async (sql: Connection, workoutId: string): Promise<boolean> => {
    try {
      setDetail(await getWorkout(sql, workoutId));
      return true;
    } catch {
      return false;
    }
  }, []);

  const saveSet = useCallback(
    async (setId: string, draft: SetDraft, rule: SetFieldRule): Promise<boolean> => {
      const workoutId = detail?.id ?? null;
      if (!detail || workoutId === null) return false;
      const block = workoutChangeBlock(detail.finishedAt);
      if (block !== null) {
        setError(block);
        return false;
      }
      const result = await once(async () => {
        const checked = draftToSetInput(draft, rule);
        if (!checked.ok) {
          setError(checked.message);
          return false;
        }
        const saved = await attempt(async (sql) => {
          await updateSet(sql, setId, checked.input);
          return true;
        });
        if (!saved) return false;
        listStaleRef.current = true;
        const refreshed = await attempt(async (sql) => refreshDetail(sql, workoutId));
        if (refreshed !== true) setError(REFRESH_FAILED);
        return true;
      });
      return result === true;
    },
    [attempt, detail, once, refreshDetail],
  );

  const removeSet = useCallback(
    async (setId: string): Promise<boolean> => {
      if (!detail) return false;
      const workoutId = detail.id;
      const block = workoutChangeBlock(detail.finishedAt);
      if (block !== null) {
        setError(block);
        return false;
      }
      const result = await once(async () => {
        const deleted = await attempt(async (sql) => {
          await deleteSet(sql, setId);
          return true;
        });
        if (!deleted) return false;
        listStaleRef.current = true;
        const refreshed = await attempt(async (sql) => refreshDetail(sql, workoutId));
        if (refreshed !== true) setError(REFRESH_FAILED);
        return true;
      });
      return result === true;
    },
    [attempt, detail, once, refreshDetail],
  );

  const removeWorkout = useCallback(async (): Promise<boolean> => {
    if (!detail) return false;
    const workoutId = detail.id;
    const block = workoutChangeBlock(detail.finishedAt);
    if (block !== null) {
      setError(block);
      return false;
    }
    const result = await once(async () => {
      const deleted = await attempt(async (sql) => {
        // The UI asks the user to confirm first; this is the explicit confirm the data layer requires.
        await deleteWorkout(sql, workoutId, { confirm: true });
        return true;
      });
      if (!deleted) return false;
      setDetail(null);
      setItems((current) => current.filter((row) => row.id !== workoutId));
      // Offsets after the deleted row have moved, so the list is read again from the first page.
      const reloaded = await attempt(readFirstPage);
      if (reloaded === null) setError('The workout was deleted, but the list could not refresh.');
      return true;
    });
    return result === true;
  }, [attempt, detail, once, readFirstPage]);

  return {
    ready,
    items,
    hasMore: nextOffset !== null,
    detail,
    unit,
    error,
    busy,
    loadMore,
    open,
    close,
    saveSet,
    removeSet,
    removeWorkout,
  };
}
