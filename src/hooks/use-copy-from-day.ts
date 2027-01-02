/**
 * Holds the "Copy from another day" overlay's state and runs its reads and its one write: the entries of
 * the chosen source day (with archived and missing foods marked), the checked selection, and the append
 * copy into the day shown on the Food tab. The copy itself is in `food/copy-from-day-view-model.ts`; the
 * rules for the day choice and the selection are there too.
 *
 * Reads: the source day is re-read whenever it changes. A read that finishes after a newer one has
 * started is ignored, so rapid previous or next taps never show the wrong day. The entries are cleared
 * while a day loads, and copying is refused unless the loaded entries belong to the chosen source day.
 *
 * Writes: one copy at a time. A second call while one runs resolves null without touching the database,
 * so a double tap appends once. Every failure is kept in `error` and resolves null; a copy reports a
 * count only when the transaction saved it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import {
  canCopy,
  type CopySourceEntry,
  copySelectedEntries,
  defaultSelection,
  defaultSourceDay,
  readSourceDay,
  setAllSelection,
  sourceDayProblem,
  toggleSelection,
} from '@/food/copy-from-day-view-model';
import { shiftDay } from '@/food/food-day-view-model';
import { deviceCrypto } from '@/platform';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was copied.';
}

export type CopyFromDayState = {
  /** The day the entries come from. Never the day shown on Food. */
  sourceDay: string;
  /** The entries of `sourceDay`, archived and missing foods included (marked, not copyable). */
  entries: CopySourceEntry[];
  /** The checked entry ids. Only copyable entries can be checked. */
  selected: ReadonlySet<string>;
  /** True once the entries of `sourceDay` have been read (successfully or not). */
  ready: boolean;
  /** Why the source day cannot be copied (for example, it is the day shown on Food), or null. */
  dayProblem: string | null;
  /** The message from the last failed action, or null. Never set after a success. */
  error: string | null;
  /** True while a read or the copy is running. Controls disable on this. */
  busy: boolean;
  /** The count the last copy wrote, or null when none has been saved for this overlay. */
  copied: number | null;
  earlierDay: () => void;
  laterDay: () => void;
  toggle: (id: string) => void;
  setAll: (on: boolean) => void;
  /** Appends the checked entries to `toDay`. Resolves the number written, or null when nothing was written. */
  copy: () => Promise<number | null>;
};

export function useCopyFromDay(toDay: string): CopyFromDayState {
  const [sourceDay, setSourceDay] = useState(() => defaultSourceDay(toDay));
  const [entries, setEntries] = useState<CopySourceEntry[]>([]);
  const [loadedDay, setLoadedDay] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  /** Starts true: the first day is read as soon as the overlay opens. */
  const [reading, setReading] = useState(true);
  const [writing, setWriting] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const writingRef = useRef(false);

  /**
   * Reads the source day each time it changes. The cleanup ends a read whose day was left, so its
   * result is never shown. The entries are cleared by `moveTo` before the read starts.
   */
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const sql: Connection = (await getDatabase()).connection;
        const rows = await readSourceDay(sql, sourceDay);
        if (!active) return;
        setEntries(rows);
        setSelected(defaultSelection(rows));
        setLoadedDay(sourceDay);
      } catch (caught) {
        if (active) setError(messageOf(caught));
      } finally {
        if (active) setReading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [sourceDay]);

  const busy = reading || writing;
  const ready = loadedDay === sourceDay && !reading;

  /** Moves to another source day: clears the old entries and selection, then the effect reads the new day. */
  const moveTo = useCallback(
    (day: string) => {
      if (busy) return;
      setError(null);
      setEntries([]);
      setLoadedDay(null);
      setSelected(new Set());
      setCopied(null);
      setReading(true);
      setSourceDay(day);
    },
    [busy],
  );

  const earlierDay = useCallback(() => moveTo(shiftDay(sourceDay, -1)), [moveTo, sourceDay]);
  const laterDay = useCallback(() => moveTo(shiftDay(sourceDay, 1)), [moveTo, sourceDay]);

  const toggle = useCallback(
    (id: string) => {
      if (busy) return;
      setSelected((current) => toggleSelection(current, entries, id));
    },
    [busy, entries],
  );

  const setAll = useCallback(
    (on: boolean) => {
      if (busy) return;
      setSelected(setAllSelection(entries, on));
    },
    [busy, entries],
  );

  const copy = useCallback(async (): Promise<number | null> => {
    if (writingRef.current) return null;
    if (!ready || !canCopy(sourceDay, toDay, selected.size, busy)) return null;
    writingRef.current = true;
    setWriting(true);
    setError(null);
    setCopied(null);
    try {
      const sql: Connection = (await getDatabase()).connection;
      const count = await copySelectedEntries(
        sql,
        {
          fromDay: sourceDay,
          toDay,
          entryIds: [...selected],
          seen: entries
            .filter((entry) => selected.has(entry.id))
            .map((entry) => ({ id: entry.id, grams: entry.grams, portionLabel: entry.portionLabel })),
        },
        { randomBytes: deviceCrypto.randomBytes },
      );
      setCopied(count);
      return count;
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    } finally {
      writingRef.current = false;
      setWriting(false);
    }
  }, [busy, entries, ready, selected, sourceDay, toDay]);

  return {
    sourceDay,
    entries,
    selected,
    ready,
    dayProblem: sourceDayProblem(sourceDay, toDay),
    error,
    busy,
    copied,
    earlierDay,
    laterDay,
    toggle,
    setAll,
    copy,
  };
}
