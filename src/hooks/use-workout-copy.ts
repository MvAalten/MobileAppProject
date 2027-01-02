/**
 * Holds the state of "Copy from a past workout" on the Gym tab and runs its reads and its one write:
 * one page of past workouts at a time ("Load more"), and copying the chosen workout with `copyWorkout`.
 * The copy creates a new open workout; the source is only read. Rules that can be pure live in
 * `workouts/copy-view-model.ts`.
 *
 * One write at a time: a copy that starts while another read or write runs returns false without
 * touching the database, so a double tap copies once. A failure is shown as `error`; a success
 * message is only set after `copyWorkout` has returned.
 */
import { useCallback, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import { acquireWriteGate, releaseWriteGate } from '@/hooks/workout-write-gate';
import { copyWorkout, type CopyWorkoutResult } from '@/workouts/copy-workout';
import { copyBlockReason, copyResultSummary } from '@/workouts/copy-view-model';
import { findOpenWorkoutId } from '@/workouts/gym-view-model';
import { HISTORY_PAGE_SIZE, mergeHistoryPage } from '@/workouts/history-view-model';
import { listWorkouts } from '@/workouts/logging';
import { listWorkoutHistory, type WorkoutHistoryItem } from '@/workouts/workout-list';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was copied.';
}

export type WorkoutCopy = {
  /** True while the picker is shown. */
  pickerOpen: boolean;
  items: WorkoutHistoryItem[];
  /** True when another page exists for "Load more". */
  hasMore: boolean;
  /** True while a read or the copy write is running. Controls disable on this. */
  busy: boolean;
  /** The message from the last failed action, or null. Never set after a success. */
  error: string | null;
  /** The text of the last successful copy, or null. Never set after a failure. */
  message: string | null;
  /** Shows the picker and reads the first page. Refused, with a message, while a workout is open. */
  openPicker: (openWorkoutId: string | null) => Promise<void>;
  closePicker: () => void;
  loadMore: () => Promise<void>;
  /**
   * Copies the chosen past workout into a new open workout. Resolves true when the copy was written,
   * so the caller can show the new workout. Nothing is written if a workout is open.
   */
  copyFrom: (item: WorkoutHistoryItem, openWorkoutId: string | null) => Promise<boolean>;
};

export function useWorkoutCopy(): WorkoutCopy {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [items, setItems] = useState<WorkoutHistoryItem[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  /** Single-flight: work that starts while another runs returns null without touching the database. */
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

  const attempt = useCallback(async <T,>(work: (sql: Connection) => Promise<T>): Promise<T | null> => {
    setError(null);
    try {
      return await work((await getDatabase()).connection);
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    }
  }, []);

  const openPicker = useCallback(
    async (openWorkoutId: string | null) => {
      setMessage(null);
      const block = copyBlockReason({ openWorkoutId, busy: false });
      if (block !== null) {
        setError(block);
        return;
      }
      setPickerOpen(true);
      await once(() =>
        attempt(async (sql) => {
          const page = await listWorkoutHistory(sql, { limit: HISTORY_PAGE_SIZE, offset: 0 });
          setItems(page.workouts);
          setNextOffset(page.nextOffset);
        }),
      );
    },
    [attempt, once],
  );

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    setError(null);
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

  const copyFrom = useCallback(
    async (item: WorkoutHistoryItem, openWorkoutId: string | null): Promise<boolean> => {
      setMessage(null);
      const result = await once(() =>
        attempt(async (sql): Promise<CopyWorkoutResult | null> => {
          // Checked again here, not only in the UI: a copy must never leave two open workouts.
          const openNow = findOpenWorkoutId(await listWorkouts(sql));
          const block = copyBlockReason({ openWorkoutId: openNow ?? openWorkoutId, busy: false });
          if (block !== null) throw new Error(block);
          return copyWorkout(sql, item.id);
        }),
      );
      if (!result) return false;
      setMessage(copyResultSummary(result, { startedAt: item.startedAt }));
      setPickerOpen(false);
      setItems([]);
      setNextOffset(null);
      return true;
    },
    [attempt, once],
  );

  return {
    pickerOpen,
    items,
    hasMore: nextOffset !== null,
    busy,
    error,
    message,
    openPicker,
    closePicker,
    loadMore,
    copyFrom,
  };
}
