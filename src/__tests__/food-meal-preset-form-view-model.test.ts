import {
  addDraftItem,
  ARCHIVE_PRESET_COPY,
  buildPresetInput,
  checkDraftItems,
  checkPresetName,
  type DraftItem,
  itemCountText,
  LOG_APPEND_COPY,
  logSummaryText,
  moveDraftItem,
  removeDraftItem,
  visiblePresets,
} from '@/food/meal-preset-form-view-model';

// The meal preset form rules must not load the device platform or the database.
// jest.mock is hoisted above the import, so this throws at import time if the module pulls the platform in.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free food module');
});

const OATS: DraftItem = { foodId: 'cf-1', foodName: 'Oats', grams: 50 };
const RICE: DraftItem = { foodId: 'cf-2', foodName: 'Rice', grams: 150 };
const MILK: DraftItem = { foodId: 'cf-3', foodName: 'Milk', grams: 200 };

describe('checkPresetName', () => {
  it('trims and accepts 1 to 80 characters', () => {
    expect(checkPresetName('  Breakfast  ')).toEqual({ ok: true, value: 'Breakfast' });
    expect(checkPresetName('a'.repeat(80)).ok).toBe(true);
  });

  it('refuses empty, too long and NUL names', () => {
    expect(checkPresetName('   ').ok).toBe(false);
    expect(checkPresetName('a'.repeat(81))).toEqual({ ok: false, message: 'The name must be at most 80 characters.' });
    expect(checkPresetName('a\u0000b').ok).toBe(false);
  });

  it('counts code points, as the data layer does', () => {
    expect(checkPresetName('😀'.repeat(80)).ok).toBe(true);
    expect(checkPresetName('😀'.repeat(81)).ok).toBe(false);
  });
});

describe('addDraftItem', () => {
  it('adds a chosen food with grams from the diary rule', () => {
    const result = addDraftItem([], { id: 'cf-1', name: 'Oats' }, '42,5');
    expect(result).toEqual({ ok: true, value: [{ foodId: 'cf-1', foodName: 'Oats', grams: 42.5 }] });
  });

  it('refuses no food chosen, and grams outside the rule', () => {
    expect(addDraftItem([], null, '100')).toEqual({ ok: false, message: 'Choose a food first.' });
    expect(addDraftItem([], { id: 'cf-1', name: 'Oats' }, '')).toEqual({ ok: false, message: 'Enter the grams.' });
    expect(addDraftItem([], { id: 'cf-1', name: 'Oats' }, '1,000')).toEqual({
      ok: false,
      message: 'Grams may have at most 1 decimal.',
    });
    expect(addDraftItem([], { id: 'cf-1', name: 'Oats' }, '5001').ok).toBe(false);
    expect(addDraftItem([], { id: 'cf-1', name: 'Oats' }, '0').ok).toBe(false);
  });

  it('refuses the 51st item', () => {
    const full = Array.from({ length: 50 }, (_, i) => ({ foodId: `cf-${i}`, foodName: 'x', grams: 1 }));
    const result = addDraftItem(full, { id: 'cf-new', name: 'New' }, '10');
    expect(result.ok).toBe(false);
  });
});

describe('moveDraftItem and removeDraftItem', () => {
  it('moves an item up and down, keeping the others in order', () => {
    expect(moveDraftItem([OATS, RICE, MILK], 2, -1)).toEqual([OATS, MILK, RICE]);
    expect(moveDraftItem([OATS, RICE, MILK], 0, 1)).toEqual([RICE, OATS, MILK]);
  });

  it('leaves the list unchanged when the move is out of range', () => {
    expect(moveDraftItem([OATS, RICE], 0, -1)).toEqual([OATS, RICE]);
    expect(moveDraftItem([OATS, RICE], 1, 1)).toEqual([OATS, RICE]);
  });

  it('removes the item at the index', () => {
    expect(removeDraftItem([OATS, RICE, MILK], 1)).toEqual([OATS, MILK]);
    expect(removeDraftItem([OATS], 5)).toEqual([OATS]);
  });

  it('does not change the list it was given', () => {
    const items = [OATS, RICE];
    moveDraftItem(items, 0, 1);
    removeDraftItem(items, 0);
    expect(items).toEqual([OATS, RICE]);
  });
});

describe('checkDraftItems and buildPresetInput', () => {
  it('needs 1 to 50 items and keeps their order', () => {
    expect(checkDraftItems([])).toEqual({
      ok: false,
      message: 'A preset needs from 1 to 50 items. It has 0.',
    });
    expect(checkDraftItems([OATS, RICE])).toEqual({
      ok: true,
      value: [
        { foodId: 'cf-1', grams: 50 },
        { foodId: 'cf-2', grams: 150 },
      ],
    });
    const fifty = Array.from({ length: 50 }, () => OATS);
    expect(checkDraftItems(fifty).ok).toBe(true);
    expect(checkDraftItems([...fifty, RICE]).ok).toBe(false);
  });

  it('checks the name first, then the items', () => {
    expect(buildPresetInput('', [OATS]).ok).toBe(false);
    expect(buildPresetInput('Lunch', []).ok).toBe(false);
    expect(buildPresetInput(' Lunch ', [OATS])).toEqual({
      ok: true,
      value: { name: 'Lunch', items: [{ foodId: 'cf-1', grams: 50 }] },
    });
  });
});

describe('log and archive words', () => {
  it('says logging is append-only, in the words the screen shows', () => {
    expect(LOG_APPEND_COPY).toBe('Adds these foods to the day. Logging the same preset again adds them again.');
  });

  it('counts the logged items in words, with the day', () => {
    expect(logSummaryText(1, '2026-01-05')).toBe('Logged 1 item to 2026-01-05.');
    expect(logSummaryText(3, '2026-01-05')).toBe('Logged 3 items to 2026-01-05.');
    expect(itemCountText(1)).toBe('1 item');
    expect(itemCountText(0)).toBe('0 items');
  });

  it('archive copy says the preset is hidden, not deleted, and its diary entries stay', () => {
    expect(ARCHIVE_PRESET_COPY).toContain('Foods already logged from it stay in the diary');
    expect(ARCHIVE_PRESET_COPY).toContain('Nothing is deleted');
  });
});

describe('visiblePresets', () => {
  const presets = [
    { name: 'Breakfast', archived: false },
    { name: 'breakfast old', archived: true },
    { name: 'Lunch', archived: false },
  ];

  it('hides archived presets unless asked, and keeps the data layer order', () => {
    expect(visiblePresets(presets, { query: '', showArchived: false }).map((p) => p.name)).toEqual([
      'Breakfast',
      'Lunch',
    ]);
    expect(visiblePresets(presets, { query: '', showArchived: true })).toHaveLength(3);
  });

  it('filters by name, case-insensitively and trimmed', () => {
    expect(visiblePresets(presets, { query: '  BREAK ', showArchived: false }).map((p) => p.name)).toEqual([
      'Breakfast',
    ]);
    expect(visiblePresets(presets, { query: 'break', showArchived: true })).toHaveLength(2);
  });
});
