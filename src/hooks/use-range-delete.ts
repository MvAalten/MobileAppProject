/**
 * Holds the state of "Delete by date range" in Settings: the count preview for a range, the delete
 * itself, and the result text. Reads and writes go through `range-delete/delete.ts`; the rules (dates,
 * span, phrase, wording) are in `range-delete/rules.ts`.
 *
 * Single-flight: a preview or delete that starts while another runs returns without touching the
 * database, so a double tap cannot delete twice. Any change to the fields clears the preview, so the
 * delete can only run on a range whose counts the user has seen.
 */
import { useCallback, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import { countRange, deleteRange } from '@/range-delete/delete';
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
  /** Clears the preview, the error and the result. Called when the fields change. */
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
        setError(checked.message);
        return;
      }
      setError(null);
      await once(async () => {
        try {
          const sql = (await getDatabase()).connection;
          const counts = await countRange(sql, checked.range.from, checked.range.to, checked.kinds);
          setPreview({
            range: checked.range,
            kinds: checked.kinds,
            counts,
            confirmText: rangeConfirmText(checked.range, counts),
          });
        } catch (caught) {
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
          const deleted = await deleteRange(sql, shown.range.from, shown.range.to, shown.kinds, { confirm: true });
          setPreview(null);
          setError(null);
          setResult(rangeResultText(shown.range, deleted));
          return true;
        } catch (caught) {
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
