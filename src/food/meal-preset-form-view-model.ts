/**
 * Pure rules for the meal preset screens: the name field, the item list while a preset is being built
 * (add, move, remove), the checks before a save, the words for logging and archiving, and the name
 * filter on the list. Device-free: it imports only constants and types from the presets and food
 * rules, never the platform or the database. The data layer (`food/presets.ts`) still checks every
 * write again, and its messages are shown as they come.
 */
import type { MealPresetItemInput } from './presets';
import { PRESET_ITEMS_MAX, PRESET_ITEMS_MIN, PRESET_NAME_MAX_LENGTH } from './presets';
import { checkGramsInput, type Checked } from './food-day-view-model';

export type { Checked };

/** One item while a preset is being built. The food name is for display only; the id is what is saved. */
export type DraftItem = {
  foodId: string;
  foodName: string;
  grams: number;
};

/** Words on the log action. Logging is append-only, and the screen says so. */
export const LOG_APPEND_COPY = 'Adds these foods to the day. Logging the same preset again adds them again.';

/**
 * Words on the archive step, matched to what the data layer does (`archivePreset`): the preset leaves
 * the list and cannot be logged, entries already logged from it stay in the diary, and nothing is deleted.
 */
export const ARCHIVE_PRESET_COPY =
  'Archiving hides this preset from the list and stops it being logged. Foods already logged from it stay in the diary. Nothing is deleted, and you can unarchive it later.';

export const ARCHIVED_PRESET_TAG = 'Archived';

/** The name field: trimmed, not empty, at most PRESET_NAME_MAX_LENGTH characters (code points, as the data layer counts). */
export function checkPresetName(text: string): Checked<string> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, message: 'Enter a name for the preset.' };
  if (trimmed.includes('\u0000')) return { ok: false, message: 'The name must not contain NUL characters.' };
  if ([...trimmed].length > PRESET_NAME_MAX_LENGTH) {
    return { ok: false, message: `The name must be at most ${PRESET_NAME_MAX_LENGTH} characters.` };
  }
  return { ok: true, value: trimmed };
}

/**
 * Adds one item to the end of the list. Needs a chosen food and grams that pass the diary's grams rule
 * (`checkGramsInput`, which refuses "1,000"). Refused when the list already has the maximum.
 */
export function addDraftItem(
  items: readonly DraftItem[],
  food: { id: string; name: string } | null,
  gramsText: string,
): Checked<DraftItem[]> {
  if (food === null) return { ok: false, message: 'Choose a food first.' };
  const grams = checkGramsInput(gramsText);
  if (!grams.ok) return grams;
  if (items.length >= PRESET_ITEMS_MAX) {
    return { ok: false, message: `A preset can have at most ${PRESET_ITEMS_MAX} items. Remove one first.` };
  }
  return { ok: true, value: [...items, { foodId: food.id, foodName: food.name, grams: grams.value }] };
}

/** Moves the item at `index` one place up (`direction` -1) or down (`direction` 1). Out of range: unchanged. */
export function moveDraftItem(items: readonly DraftItem[], index: number, direction: -1 | 1): DraftItem[] {
  const target = index + direction;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
}

/** Removes the item at `index`. Out of range: unchanged. */
export function removeDraftItem(items: readonly DraftItem[], index: number): DraftItem[] {
  return items.filter((_, position) => position !== index);
}

/** The list as the data layer takes it, in order. Refused when it has fewer than 1 or more than 50 items. */
export function checkDraftItems(items: readonly DraftItem[]): Checked<MealPresetItemInput[]> {
  if (items.length < PRESET_ITEMS_MIN || items.length > PRESET_ITEMS_MAX) {
    return {
      ok: false,
      message: `A preset needs from ${PRESET_ITEMS_MIN} to ${PRESET_ITEMS_MAX} items. It has ${items.length}.`,
    };
  }
  return { ok: true, value: items.map((item) => ({ foodId: item.foodId, grams: item.grams })) };
}

/** The whole form: name and item list. Stops at the first problem and names it. */
export function buildPresetInput(
  name: string,
  items: readonly DraftItem[],
): Checked<{ name: string; items: MealPresetItemInput[] }> {
  const checkedName = checkPresetName(name);
  if (!checkedName.ok) return checkedName;
  const checkedItems = checkDraftItems(items);
  if (!checkedItems.ok) return checkedItems;
  return { ok: true, value: { name: checkedName.value, items: checkedItems.value } };
}

/** The line shown after a successful log: how many items went to which day. Never says "0". */
export function logSummaryText(count: number, day: string): string {
  return `Logged ${count} ${count === 1 ? 'item' : 'items'} to ${day}.`;
}

export function itemCountText(count: number): string {
  return `${count} ${count === 1 ? 'item' : 'items'}`;
}

/** Name filter: case-insensitive, trimmed. Archived presets are left out unless asked for. Order is kept. */
export function visiblePresets<T extends { name: string; archived: boolean }>(
  presets: readonly T[],
  options: { query: string; showArchived: boolean },
): T[] {
  const needle = options.query.trim().toLocaleLowerCase();
  return presets.filter(
    (preset) =>
      (options.showArchived || !preset.archived) &&
      (needle === '' || preset.name.toLocaleLowerCase().includes(needle)),
  );
}
