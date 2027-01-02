/**
 * Holds the state of "Delete by date range" in Settings: the count preview for a range, the delete
 * itself, and the result text. Reads and writes go through `range-delete/delete.ts`; the rules (dates,
 * span, phrase, wording) are in `range-delete/rules.ts`.
 *
 * What is guaranteed:
 * - Single-flight: a preview or delete that starts while another runs returns without touching the
 *   database, so a double tap cannot delete twice.
 * - The phrase is checked here, not only in the UI: a wrong phrase returns false and deletes nothing.
 * - Any change to the fields clears the preview (and the result and error). A preview that finishes
 *   after a change, or after a newer preview started, is discarded instead of shown.
 * - The delete is bound to the rows the user saw: the preview snapshot (range, kinds, counts and the exact
 *   row ids) is passed to `deleteRange`, which recomputes the ids inside its transaction and deletes only
 *   when they equal the previewed ids. The delete removes exactly the rows in the preview, or nothing. If
 *   the data changed since the preview (a workout moved in or out of the range, a diary row added,
 *   removed or moved), it deletes nothing and the error asks the user to preview again. The preview is
 *   cleared after a failed delete for this reason.
 * - Not guaranteed: protection against other writers outside this app connection. The recount and the
 *   delete share one transaction on the app connection; that is the whole of the check.
 */
import { useCallback, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import { deleteRange, snapshotRange, type RangePreviewSnapshot } from '@/range-delete/delete';
import {
  checkRange,
  phraseMatches,
  rangeConfirmText,
  rangeResultText,
  RANGE_CONFIRM_PHRASE,
  RangeDeleteInputError,
  type DateRange,
  type RangeCounts,
  type RangeKinds,
} from '@/range-delete/rules';

export type RangePreview = {
  range: DateRange;
  kinds: RangeKinds;
  counts: RangeCounts;
  /** The confirmation text for these counts. */
  confirmText: string;
  /** The exact rows this preview selected. The delete is bound to them. */
  snapshot: RangePreviewSnapshot;
};

export type RangeDeleteState = {
  busy: boolean;
  /** The message from the last failed action, or null. */
  error: string | null;
  /** The counts of the last preview, or null when there is none (or the fields changed since). */
  preview: RangePreview | null;
  /** The text of the last successful delete, or null. */
  result: string | null;
  /** Counts the range in the fields. Shows the error or the preview. */
  previewRange: (from: string, to: string, kinds: RangeKinds) => Promise<void>;
  /** Deletes the previewed range. Only runs when `typed` is exactly the confirmation phrase and a preview exists. */
  deletePreviewed: (typed: string) => Promise<boolean>;
  /** Clears the preview, the error and the result, and discards any preview still in flight. Called when the fields change. */
  clear: () => void;
};

function messageOf(error: unknown): string {
  if (error instanceof RangeDeleteInputError) return error.message;
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was deleted.';
}

export function useRangeDelete(): RangeDeleteState {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RangePreview | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const busyRef = useRef(false);
  // Bumped when a preview starts and when the fields change. A preview result is applied only while
  // its number is still the current one, so a stale count can never reappear after a change.
  const requestRef = useRef(0);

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

  const clear = useCallback(() => {
    requestRef.current += 1;
    setPreview(null);
    setError(null);
    setResult(null);
  }, []);

  const previewRange = useCallback(
    async (from: string, to: string, kinds: RangeKinds) => {
      setResult(null);
      setPreview(null);
      const checked = checkRange(from, to, kinds);
      if (!checked.ok) {
        requestRef.current += 1;
        setError(checked.message);
        return;
      }
      setError(null);
      await once(async () => {
        const request = (requestRef.current += 1);
        const isCurrent = () => request === requestRef.current;
        try {
          const sql = (await getDatabase()).connection;
          const snapshot = await snapshotRange(sql, checked.range.from, checked.range.to, checked.kinds);
          if (!isCurrent()) return;
          setPreview({
            range: checked.range,
            kinds: checked.kinds,
            counts: snapshot.counts,
            confirmText: rangeConfirmText(checked.range, snapshot.counts),
            snapshot,
          });
        } catch (caught) {
          if (!isCurrent()) return;
          setError(messageOf(caught));
        }
      });
    },
    [once],
  );

  const deletePreviewed = useCallback(
    async (typed: string): Promise<boolean> => {
      const shown = preview;
      if (!shown) return false;
      if (!phraseMatches(typed)) {
        setError(`Type ${RANGE_CONFIRM_PHRASE} exactly as shown. Nothing was deleted.`);
        return false;
      }
      const outcome = await once(async () => {
        try {
          const sql = (await getDatabase()).connection;
          const deleted = await deleteRange(sql, shown.range.from, shown.range.to, shown.kinds, {
            confirm: true,
            expected: shown.snapshot,
          });
          setPreview(null);
          setError(null);
          setResult(rangeResultText(shown.range, deleted));
          return true;
        } catch (caught) {
          // Nothing was deleted. The counts on screen may be stale, so the user previews again.
          setPreview(null);
          setError(messageOf(caught));
          return false;
        }
      });
      return outcome === true;
    },
    [once, preview],
  );

  return { busy, error, preview, result, previewRange, deletePreviewed, clear };
}
