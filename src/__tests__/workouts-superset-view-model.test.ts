import {
  GROUP_BUSY_MESSAGE,
  groupBlockReason,
  groupsInOrder,
  selectionInWorkoutOrder,
  supersetLabel,
  ungroupLabel,
  ungroupedEntries,
} from '@/workouts/superset-view-model';

// The superset view model must not load the device platform. This mock throws if anything requires it.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free workout module');
});

const entries = [
  { id: 'wrx-1', supersetGroup: null },
  { id: 'wrx-2', supersetGroup: 1 },
  { id: 'wrx-3', supersetGroup: 1 },
  { id: 'wrx-4', supersetGroup: null },
  { id: 'wrx-5', supersetGroup: null },
];

describe('superset view model', () => {
  it('labels a group with a letter', () => {
    expect(supersetLabel(1)).toBe('Superset A');
    expect(supersetLabel(2)).toBe('Superset B');
    expect(supersetLabel(26)).toBe('Superset Z');
    expect(supersetLabel(27)).toBe('Superset 27');
    expect(ungroupLabel(2)).toBe('Ungroup Superset B');
  });

  it('offers only entries that are in no group, in workout order', () => {
    expect(ungroupedEntries(entries)).toEqual(['wrx-1', 'wrx-4', 'wrx-5']);
  });

  it('keeps the selection in workout order and drops entries already grouped', () => {
    expect(selectionInWorkoutOrder(entries, ['wrx-5', 'wrx-2', 'wrx-1'])).toEqual(['wrx-1', 'wrx-5']);
    expect(selectionInWorkoutOrder(entries, [])).toEqual([]);
  });

  it('allows a group of 2 to 6 selected exercises and says why otherwise', () => {
    expect(groupBlockReason({ selectedCount: 1, busy: false })).toBe('Pick at least 2 exercises to group.');
    expect(groupBlockReason({ selectedCount: 2, busy: false })).toBeNull();
    expect(groupBlockReason({ selectedCount: 6, busy: false })).toBeNull();
    expect(groupBlockReason({ selectedCount: 7, busy: false })).toBe('Pick at most 6 exercises to group.');
  });

  it('blocks grouping while a write is busy', () => {
    expect(groupBlockReason({ selectedCount: 2, busy: true })).toBe(GROUP_BUSY_MESSAGE);
  });

  it('lists distinct groups in the order they first appear', () => {
    expect(groupsInOrder([{ supersetGroup: 2 }, { supersetGroup: null }, { supersetGroup: 2 }, { supersetGroup: 1 }])).toEqual([2, 1]);
  });
});
