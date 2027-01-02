import {
  ARCHIVE_COPY,
  buildCustomFoodInput,
  checkBarcodeField,
  checkNameField,
  draftFromFood,
  EMPTY_DRAFT,
  filterFoodsByName,
  macroSumMessage,
  nutrientFieldText,
  nutrientText,
  parseGramsField,
  parseKcalField,
  per100gLine,
  visibleFoods,
} from '@/food/custom-food-form-view-model';
import type { CustomFood } from '@/food/custom-foods';

// The custom food form rules must not load the device platform or the database.
// jest.mock is hoisted above the import, so this throws at import time if the module pulls the platform in.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free food module');
});

function food(overrides: Partial<CustomFood> = {}): CustomFood {
  return {
    id: 'cf-1',
    name: 'Oats',
    barcode: null,
    kcal: null,
    proteinG: null,
    carbsG: null,
    fatG: null,
    fibreG: null,
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('empty nutrient fields are not given, never zero', () => {
  it('an empty kcal or gram field parses to null', () => {
    expect(parseKcalField('')).toEqual({ ok: true, value: null });
    expect(parseKcalField('   ')).toEqual({ ok: true, value: null });
    expect(parseGramsField('', 'Protein')).toEqual({ ok: true, value: null });
  });

  it('an explicit zero stays zero', () => {
    expect(parseGramsField('0', 'Fat')).toEqual({ ok: true, value: 0 });
    expect(parseKcalField('0')).toEqual({ ok: true, value: 0 });
  });

  it('NULL displays as "not given" and an empty form field, never 0', () => {
    expect(nutrientText(null, 'g')).toBe('not given');
    expect(nutrientText(0, 'g')).toBe('0 g');
    expect(nutrientFieldText(null)).toBe('');
    expect(nutrientFieldText(0)).toBe('0');
    expect(per100gLine(food({ kcal: 250, proteinG: null }))).toBe(
      'Energy 250 kcal · protein not given · carbs not given · fat not given · fibre not given',
    );
  });
});

describe('nutrient parsing', () => {
  it('accepts a comma or a dot and at most 2 decimals', () => {
    expect(parseGramsField('3,5', 'Protein')).toEqual({ ok: true, value: 3.5 });
    expect(parseGramsField('3.25', 'Protein')).toEqual({ ok: true, value: 3.25 });
  });

  it('refuses three decimals, signs, letters and values over the limit', () => {
    expect(parseGramsField('1.234', 'Fat').ok).toBe(false);
    expect(parseGramsField('-1', 'Fat').ok).toBe(false);
    expect(parseGramsField('ten', 'Fat').ok).toBe(false);
    expect(parseGramsField('1001', 'Fat').ok).toBe(false);
    expect(parseKcalField('250.5').ok).toBe(false);
    expect(parseKcalField('901').ok).toBe(false);
  });

  it('names the field in a refusal', () => {
    const checked = parseGramsField('x', 'Fibre');
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.message).toMatch(/^Fibre /);
  });
});

describe('macro-sum rule', () => {
  it('passes at exactly 100 g and fails just over it', () => {
    expect(macroSumMessage({ proteinG: 40, carbsG: 30, fatG: 20, fibreG: 10 })).toBeNull();
    const message = macroSumMessage({ proteinG: 40, carbsG: 30, fatG: 20, fibreG: 10.5 });
    expect(message).toMatch(/together are 100\.5 g per 100 g, but may not exceed 100 g/);
  });

  it('ignores NULL values, and float error does not flip the result', () => {
    expect(macroSumMessage({ proteinG: 0.1, carbsG: 0.2, fatG: null, fibreG: null })).toBeNull();
    // 33.33 + 33.33 + 33.34 = 100.00 exactly in hundredths
    expect(macroSumMessage({ proteinG: 33.33, carbsG: 33.33, fatG: 33.34, fibreG: null })).toBeNull();
  });

  it('blocks the whole form before a save when it is broken', () => {
    const checked = buildCustomFoodInput({
      ...EMPTY_DRAFT,
      name: 'Bad',
      proteinG: '60',
      carbsG: '50',
    });
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.message).toMatch(/Nothing was saved/);
  });
});

describe('name field', () => {
  it('trims, refuses empty and over-long names', () => {
    expect(checkNameField('  Oats  ')).toEqual({ ok: true, value: 'Oats' });
    expect(checkNameField('   ').ok).toBe(false);
    expect(checkNameField('a'.repeat(81)).ok).toBe(false);
    expect(checkNameField('a'.repeat(80)).ok).toBe(true);
  });
});

describe('barcode field', () => {
  it('empty is no barcode', () => {
    expect(checkBarcodeField('')).toEqual({ ok: true, value: null });
  });

  it('a valid EAN-13 is stored as GTIN-14', () => {
    // 4006381333931 has a valid check digit
    expect(checkBarcodeField('4006381333931')).toEqual({ ok: true, value: '04006381333931' });
  });

  it('refuses non-digits, a bad check digit and restricted codes', () => {
    expect(checkBarcodeField('4006381333932').ok).toBe(false);
    expect(checkBarcodeField('40063A1333931').ok).toBe(false);
    // UPC-A starting with 2 is a restricted (in-store) code
    const restricted = checkBarcodeField('200000000004');
    expect(restricted.ok).toBe(false);
    if (!restricted.ok) expect(restricted.message).toMatch(/restricted/);
  });
});

describe('form to data layer input', () => {
  it('builds a full input with null for empty fields', () => {
    const checked = buildCustomFoodInput({
      ...EMPTY_DRAFT,
      name: ' Oats ',
      kcal: '370',
      proteinG: '13',
    });
    expect(checked).toEqual({
      ok: true,
      value: {
        name: 'Oats',
        barcode: null,
        kcal: 370,
        proteinG: 13,
        carbsG: null,
        fatG: null,
        fibreG: null,
      },
    });
  });

  it('round-trips an existing food through the form text', () => {
    const existing = food({ kcal: 0, proteinG: 2.5, barcode: '04006381333931' });
    const draft = draftFromFood(existing);
    expect(draft.kcal).toBe('0');
    expect(draft.carbsG).toBe('');
    const checked = buildCustomFoodInput(draft);
    expect(checked.ok).toBe(true);
    if (checked.ok) {
      expect(checked.value.barcode).toBe('04006381333931');
      expect(checked.value.carbsG).toBeNull();
    }
  });
});

describe('list filter and archived visibility', () => {
  const foods = [
    food({ id: 'cf-1', name: 'Oats' }),
    food({ id: 'cf-2', name: 'Greek yogurt' }),
    food({ id: 'cf-3', name: 'Old oats', archived: true }),
  ];

  it('filters by name without case and keeps the order', () => {
    expect(filterFoodsByName(foods, 'OAT').map((f) => f.id)).toEqual(['cf-1', 'cf-3']);
    expect(filterFoodsByName(foods, '  ').length).toBe(3);
  });

  it('hides archived foods unless asked for', () => {
    expect(visibleFoods(foods, { query: '', showArchived: false }).map((f) => f.id)).toEqual(['cf-1', 'cf-2']);
    expect(visibleFoods(foods, { query: '', showArchived: true }).length).toBe(3);
  });

  it('archive copy says the diary keeps past entries', () => {
    expect(ARCHIVE_COPY).toMatch(/Diary entries already logged with it stay/);
  });
});
