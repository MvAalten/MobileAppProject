/**
 * Pure rules for the custom food screens: the text in each form field becomes a value or a message
 * (an empty nutrient field is "not given", NULL, never zero), the macro-sum rule is checked before a
 * save, the barcode field is checked with the barcode rules, and the list is filtered by name. Also the
 * words shown for NULL values and for archiving.
 *
 * Device-free: it imports only the custom food data layer's constants and the barcode helper, never the
 * platform or the database. The data layer (`custom-foods.ts`) still checks every write again.
 */
import { classifyBarcode } from '@/barcode/gtin';
import {
  type CustomFood,
  type CustomFoodInput,
  KCAL_MAX,
  MACRO_SUM_MAX,
  NAME_MAX_LENGTH,
  NUTRIENT_MAX,
} from './custom-foods';

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

/** The text the user typed in the form. Every field is a string; an empty string means "not given". */
export type CustomFoodDraft = {
  name: string;
  barcode: string;
  kcal: string;
  proteinG: string;
  carbsG: string;
  fatG: string;
  fibreG: string;
};

export const EMPTY_DRAFT: CustomFoodDraft = {
  name: '',
  barcode: '',
  kcal: '',
  proteinG: '',
  carbsG: '',
  fatG: '',
  fibreG: '',
};

/** The text for NULL, in lists and the form. A null value is never shown as 0. */
export const NOT_GIVEN = 'not given';

/** Words shown on the archive step, matched to what the data layer does (`archiveCustomFood`). */
export const ARCHIVE_COPY =
  "Archiving hides this food from the diary's food list and from the add form. Diary entries already logged with it stay, with their values. Nothing is deleted, and you can unarchive it later.";

export const ARCHIVED_TAG = 'Archived';

/** The name's length in code points, as the data layer counts it. */
function codePointLength(text: string): number {
  return [...text].length;
}

/** The name field: trimmed, not empty, at most NAME_MAX_LENGTH characters. */
export function checkNameField(text: string): Checked<string> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, message: 'Enter a name for the food.' };
  if (codePointLength(trimmed) > NAME_MAX_LENGTH) {
    return { ok: false, message: `The name must be at most ${NAME_MAX_LENGTH} characters.` };
  }
  return { ok: true, value: trimmed };
}

/**
 * A kcal field: empty is NULL (not given). Otherwise a whole number from 0 to KCAL_MAX per 100 g.
 */
export function parseKcalField(text: string): Checked<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: 'Energy must be a whole number of kcal, such as 250.' };
  const kcal = Number(trimmed);
  if (kcal > KCAL_MAX) return { ok: false, message: `Energy must be at most ${KCAL_MAX} kcal per 100 g.` };
  return { ok: true, value: kcal };
}

/**
 * A gram field (protein, carbs, fat, fibre) per 100 g: empty is NULL (not given). Otherwise a number
 * with at most 2 decimals, from 0 to NUTRIENT_MAX. A comma is accepted as the decimal mark.
 */
export function parseGramsField(text: string, label: string): Checked<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+([.,]\d{1,2})?$/.test(trimmed)) {
    return { ok: false, message: `${label} must be a number of grams with at most 2 decimals, such as 12 or 3.5.` };
  }
  const grams = Number(trimmed.replace(',', '.'));
  if (grams > NUTRIENT_MAX) return { ok: false, message: `${label} must be at most ${NUTRIENT_MAX} g per 100 g.` };
  return { ok: true, value: grams };
}

/** The display text of a stored value: the number, or "not given" for NULL. Never "0" for NULL. */
export function nutrientText(value: number | null, unit: string): string {
  return value === null ? NOT_GIVEN : `${value} ${unit}`;
}

/** The text that goes back into a form field. NULL becomes an empty field, not "0". */
export function nutrientFieldText(value: number | null): string {
  return value === null ? '' : String(value);
}

/**
 * Macro-sum rule: protein + carbs + fat + fibre may not exceed MACRO_SUM_MAX g per 100 g. A NULL value
 * adds nothing. Summed in hundredths of a gram, as the data layer does. Returns a plain message, or null.
 */
export function macroSumMessage(values: {
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  fibreG: number | null;
}): string | null {
  let centi = 0;
  for (const value of [values.proteinG, values.carbsG, values.fatG, values.fibreG]) {
    if (value !== null) centi += Math.round(value * 100);
  }
  if (centi <= MACRO_SUM_MAX * 100) return null;
  const sum = (centi / 100).toFixed(2).replace(/\.?0+$/, '');
  return `Protein, carbohydrate, fat and fibre together are ${sum} g per 100 g, but may not exceed ${MACRO_SUM_MAX} g. Lower one of them. Nothing was saved.`;
}

/**
 * The barcode field: empty is "no barcode" (null). Otherwise digits only, checked with the barcode
 * rules (EAN-8, UPC-A, EAN-13 or GTIN-14 with a valid check digit; restricted in-store codes refused).
 * The value is the GTIN-14 the data layer stores.
 */
export function checkBarcodeField(text: string): Checked<string | null> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: 'The barcode must be digits only: 8, 12, 13 or 14 digits.' };
  }
  const result = classifyBarcode(trimmed);
  if (result.kind === 'restricted') {
    return {
      ok: false,
      message: 'This is a restricted code (an in-store, weighed or priced item), not a product barcode. It cannot be saved.',
    };
  }
  if (result.kind === 'invalid') {
    return { ok: false, message: 'The barcode is not valid: check the length and the last digit.' };
  }
  return { ok: true, value: result.gtin14 };
}

/**
 * Turns the whole form into the data layer's input. Stops at the first problem and names it. The
 * macro-sum rule is checked here too, so the user sees it before a save is attempted.
 */
export function buildCustomFoodInput(draft: CustomFoodDraft): Checked<CustomFoodInput> {
  const name = checkNameField(draft.name);
  if (!name.ok) return name;
  const barcode = checkBarcodeField(draft.barcode);
  if (!barcode.ok) return barcode;
  const kcal = parseKcalField(draft.kcal);
  if (!kcal.ok) return kcal;
  const protein = parseGramsField(draft.proteinG, 'Protein');
  if (!protein.ok) return protein;
  const carbs = parseGramsField(draft.carbsG, 'Carbohydrate');
  if (!carbs.ok) return carbs;
  const fat = parseGramsField(draft.fatG, 'Fat');
  if (!fat.ok) return fat;
  const fibre = parseGramsField(draft.fibreG, 'Fibre');
  if (!fibre.ok) return fibre;

  const sumProblem = macroSumMessage({
    proteinG: protein.value,
    carbsG: carbs.value,
    fatG: fat.value,
    fibreG: fibre.value,
  });
  if (sumProblem !== null) return { ok: false, message: sumProblem };

  return {
    ok: true,
    value: {
      name: name.value,
      barcode: barcode.value,
      kcal: kcal.value,
      proteinG: protein.value,
      carbsG: carbs.value,
      fatG: fat.value,
      fibreG: fibre.value,
    },
  };
}

/** The form text for an existing food, for editing. NULL values become empty fields. */
export function draftFromFood(food: CustomFood): CustomFoodDraft {
  return {
    name: food.name,
    barcode: food.barcode ?? '',
    kcal: nutrientFieldText(food.kcal),
    proteinG: nutrientFieldText(food.proteinG),
    carbsG: nutrientFieldText(food.carbsG),
    fatG: nutrientFieldText(food.fatG),
    fibreG: nutrientFieldText(food.fibreG),
  };
}

/** One line per food listing the per-100 g values; NULL is "not given". */
export function per100gLine(food: CustomFood): string {
  return [
    `Energy ${nutrientText(food.kcal, 'kcal')}`,
    `protein ${nutrientText(food.proteinG, 'g')}`,
    `carbs ${nutrientText(food.carbsG, 'g')}`,
    `fat ${nutrientText(food.fatG, 'g')}`,
    `fibre ${nutrientText(food.fibreG, 'g')}`,
  ].join(' · ');
}

/** Name filter: case-insensitive, trimmed. An empty filter keeps every food. Order is kept. */
export function filterFoodsByName(foods: readonly CustomFood[], query: string): CustomFood[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return [...foods];
  return foods.filter((food) => food.name.toLocaleLowerCase().includes(needle));
}

/** The list for the screen: archived foods only when asked for, filtered by name. */
export function visibleFoods(
  foods: readonly CustomFood[],
  options: { query: string; showArchived: boolean },
): CustomFood[] {
  const shown = options.showArchived ? foods : foods.filter((food) => !food.archived);
  return filterFoodsByName(shown, options.query);
}
