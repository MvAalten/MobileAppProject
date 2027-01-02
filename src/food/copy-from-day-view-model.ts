/**
 * Copy from another day: the pure rules and the append-only copy of selected diary entries. Device-free:
 * it imports only the diary's exports and the database type, never the platform. Reads and writes for
 * the screen are in `hooks/use-copy-from-day.ts`; the screen is `components/copy-from-day.tsx`.
 *
 * Copying appends new diary entries to the day shown on the Food tab (`toDay`). It never writes to the
 * source day. Each copy keeps the food, grams and portion label; nothing is computed, so an entry whose
 * food gives no value for a nutrient copies as unknown (NULL), never as zero.
 *
 * Archived or missing foods cannot be copied. The source list shows them disabled with the reason, and
 * the copy refuses the whole write (naming the food) if one of them is selected when the copy runs.
 *
 * The copy runs in one transaction that re-reads the source day first, so a selection that is no
 * longer on the day is refused rather than silently dropped.
 */
import type { Database } from '@/db';
import type { RandomBytes } from './custom-foods';
import {
  checkDay,
  type DiaryEntry,
  DiaryInputError,
  type FoodSource,
  insertEntry,
  listDay,
  newDiaryEntryId,
  readFood,
} from './diary';
import { shiftDay } from './food-day-view-model';

type Sql = Pick<Database['connection'], 'execute' | 'transaction'>;
type Reader = Pick<Database['connection'], 'execute'>;

export const COPY_APPEND_COPY = 'Adds these foods to the day. Copying the same items again adds them again.';
export const ARCHIVED_SOURCE_REASON = 'This food is archived, so it cannot be copied.';
export const MISSING_SOURCE_REASON = 'This food is no longer available, so it cannot be copied.';
export const SAME_DAY_COPY = 'Pick a different day. A day cannot be copied onto itself.';

/** Thrown when the copy cannot run as selected (an entry is no longer on the source day). */
export class CopyFromDayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CopyFromDayError';
  }
}

/** One entry of the source day as the screen lists it. */
export type CopySourceEntry = {
  id: string;
  foodId: string;
  foodSource: FoodSource;
  /** The food's current name; null when the food row is missing. */
  foodName: string | null;
  grams: number;
  portionLabel: string | null;
  /** Display kcal, one decimal; null when the food gives no kcal (shown as not given, never 0). */
  kcal: number | null;
  archived: boolean;
  missing: boolean;
  /** False for archived or missing foods: they are listed but cannot be selected. */
  copyable: boolean;
  /** Why the entry cannot be copied, or null when it can. */
  reason: string | null;
};

// ---- day choice --------------------------------------------------------------------------------

/** The source day offered first: the day before the day shown on Food. Never the day itself. */
export function defaultSourceDay(toDay: string): string {
  return shiftDay(checkDay(toDay), -1);
}

/** Null when `sourceDay` can be copied to `toDay`; otherwise the sentence that says why not. */
export function sourceDayProblem(sourceDay: string, toDay: string): string | null {
  return sourceDay === toDay ? SAME_DAY_COPY : null;
}

// ---- selection ----------------------------------------------------------------------------------

/** Every entry that can be copied is checked by default; archived and missing foods are never checked. */
export function defaultSelection(entries: readonly CopySourceEntry[]): Set<string> {
  return new Set(entries.filter((entry) => entry.copyable).map((entry) => entry.id));
}

/** Flips one entry. An entry that cannot be copied is never added. Returns a new set. */
export function toggleSelection(
  selected: ReadonlySet<string>,
  entries: readonly CopySourceEntry[],
  id: string,
): Set<string> {
  const entry = entries.find((candidate) => candidate.id === id);
  const next = new Set(selected);
  if (!entry || !entry.copyable) return next;
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Checks every copyable entry (`on`) or clears the selection. Never adds an entry that cannot be copied. */
export function setAllSelection(entries: readonly CopySourceEntry[], on: boolean): Set<string> {
  return on ? defaultSelection(entries) : new Set();
}

/** True when the copy button may be pressed: a different day, something selected, and nothing running. */
export function canCopy(sourceDay: string, toDay: string, selectedCount: number, busy: boolean): boolean {
  return !busy && sourceDayProblem(sourceDay, toDay) === null && selectedCount > 0;
}

// ---- text ----------------------------------------------------------------------------------------

/** The result line after a copy. `count` is the number the copy wrote, from the transaction. */
export function copySummaryText(count: number, toDay: string): string {
  if (count === 0) return 'Nothing was copied.';
  if (count === 1) return `Copied 1 entry to ${toDay}.`;
  return `Copied ${count} entries to ${toDay}.`;
}

export function copyButtonText(toDay: string): string {
  return `Copy to ${toDay}`;
}

export function kcalText(kcal: number | null): string {
  return kcal === null ? 'kcal not given' : `${kcal} kcal`;
}

// ---- reading the source day -----------------------------------------------------------------------

/**
 * The entries of `day` for the screen, with each food's archived or missing state. Read only. A day
 * with no entries gives an empty list (the screen says so; it is not an error).
 */
export async function readSourceDay(sql: Reader, day: string): Promise<CopySourceEntry[]> {
  const view = await listDay(sql, checkDay(day));
  const foods = new Map<string, Awaited<ReturnType<typeof readFood>>>();
  const out: CopySourceEntry[] = [];
  for (const entry of view.entries) {
    const key = `${entry.foodSource}:${entry.foodId}`;
    if (!foods.has(key)) foods.set(key, await readFood(sql, entry.foodSource, entry.foodId));
    const state = foods.get(key) ?? null;
    out.push(toSourceEntry(entry, state));
  }
  return out;
}

function toSourceEntry(entry: DiaryEntry, state: Awaited<ReturnType<typeof readFood>>): CopySourceEntry {
  const missing = state === null;
  const archived = state !== null && state.archived;
  const copyable = !missing && !archived;
  return {
    id: entry.id,
    foodId: entry.foodId,
    foodSource: entry.foodSource,
    foodName: entry.foodName,
    grams: entry.grams,
    portionLabel: entry.portionLabel,
    kcal: entry.kcal,
    archived,
    missing,
    copyable,
    reason: copyable ? null : archived ? ARCHIVED_SOURCE_REASON : MISSING_SOURCE_REASON,
  };
}

// ---- the append-only copy -------------------------------------------------------------------------

export type CopySelectedInput = {
  fromDay: string;
  toDay: string;
  /** The entry ids the user checked. Copied in the source day's creation order. */
  entryIds: readonly string[];
  /**
   * What the user saw for each checked entry. When given, a checked entry whose grams or portion
   * label changed since the list was read is refused, not copied at the new amount.
   */
  seen?: readonly { id: string; grams: number; portionLabel: string | null }[];
};

export type CopySelectedOptions = {
  randomBytes: RandomBytes;
  /** ISO timestamp for `created_at` of the copies; defaults to now. */
  now?: string;
};

/**
 * Appends one new diary entry to `toDay` for each checked entry of `fromDay`, in one transaction, and
 * returns how many were written. The source day is only read. Nothing is written when a check fails:
 * a selected entry no longer on the day (`CopyFromDayError`), or an archived or missing food
 * (`CopyFromDayError`, which names the food). Entries already on `toDay` are kept.
 */
export async function copySelectedEntries(
  sql: Sql,
  input: CopySelectedInput,
  options: CopySelectedOptions,
): Promise<number> {
  const from = checkDay(input.fromDay);
  const to = checkDay(input.toDay);
  if (from === to) throw new DiaryInputError(SAME_DAY_COPY);
  const wanted = new Set(input.entryIds);
  if (wanted.size === 0) return 0;

  const now = options.now ?? new Date().toISOString();
  let copied = 0;
  await sql.transaction(async (tx) => {
    const view = await listDay(tx, from);
    const present = new Set(view.entries.map((entry) => entry.id));
    for (const id of wanted) {
      if (!present.has(id)) {
        throw new CopyFromDayError(
          `An entry you selected is no longer on ${from}. Nothing was copied. Reload the day and try again.`,
        );
      }
    }
    // Source order (creation order), not the order the user ticked them.
    const chosen = view.entries.filter((entry) => wanted.has(entry.id));
    if (input.seen) {
      const seenById = new Map(input.seen.map((row) => [row.id, row]));
      for (const entry of chosen) {
        const shown = seenById.get(entry.id);
        if (shown && (shown.grams !== entry.grams || shown.portionLabel !== entry.portionLabel)) {
          throw new CopyFromDayError(
            `An entry you selected changed on ${from} after you opened the list. Nothing was copied. Reload the day and try again.`,
          );
        }
      }
    }
    // Check every food before the first write, so a refusal leaves the diary as it was.
    for (const entry of chosen) {
      const food = await readFood(tx, entry.foodSource, entry.foodId);
      if (!food) {
        throw new CopyFromDayError(
          `An entry you selected refers to a food that no longer exists. Nothing was copied. Reload the day and uncheck it.`,
        );
      }
      if (food.archived) {
        throw new CopyFromDayError(
          `${food.name} is archived, so it cannot be copied. Nothing was copied. Uncheck it to copy the rest.`,
        );
      }
    }
    for (const entry of chosen) {
      const id = await newDiaryEntryId(options.randomBytes);
      await insertEntry(tx, {
        id,
        day: to,
        foodId: entry.foodId,
        source: entry.foodSource,
        grams: entry.grams,
        portionLabel: entry.portionLabel,
        createdAt: now,
      });
      copied += 1;
    }
  });
  return copied;
}

