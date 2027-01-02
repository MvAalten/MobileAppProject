/**
 * The superset control on the Gym tab's open workout: pick two or more consecutive exercises and
 * group them, or ungroup an existing group. The labels and the "Group" rule are in
 * `workouts/superset-view-model.ts`; the write is `groupSuperset` / `ungroupSuperset` in
 * `hooks/use-workout-logger.ts`, which also shows any refusal. This control changes only the open
 * workout's grouping: no sets, weights or other workouts.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { LoggedExercise } from '@/workouts/logging';
import {
  groupBlockReason,
  groupsInOrder,
  selectionInWorkoutOrder,
  supersetLabel,
  ungroupedEntries,
  ungroupLabel,
} from '@/workouts/superset-view-model';

export function WorkoutSuperset({
  entries,
  busy,
  onGroup,
  onUngroup,
}: {
  entries: LoggedExercise[];
  busy: boolean;
  /** Resolves true when the group was written. The selection is cleared only then. */
  onGroup: (workoutExerciseIds: string[]) => Promise<boolean>;
  onUngroup: (group: number) => Promise<boolean>;
}) {
  const theme = useTheme();
  const [selected, setSelected] = useState<string[]>([]);

  const offered = ungroupedEntries(entries);
  const chosen = selectionInWorkoutOrder(entries, selected);
  const blocked = groupBlockReason({ selectedCount: chosen.length, busy });
  const groups = groupsInOrder(entries);

  if (offered.length < 2 && groups.length === 0) return null;

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]));
  }

  async function groupChosen() {
    if (blocked !== null) return;
    const done = await onGroup(chosen);
    if (done) setSelected([]);
  }

  return (
    <View style={styles.section} testID="gym-supersets">
      <ThemedText type="smallBold">Supersets</ThemedText>
      {offered.length >= 2 ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            Pick exercises that sit next to each other, then group them.
          </ThemedText>
          <View style={styles.chips}>
            {entries
              .filter((entry) => entry.supersetGroup === null)
              .map((entry) => {
                const on = chosen.includes(entry.id);
                return (
                  <Pressable
                    key={entry.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on, disabled: busy }}
                    disabled={busy}
                    onPress={() => toggle(entry.id)}
                    style={[styles.chip, { backgroundColor: on ? theme.backgroundSelected : theme.backgroundElement }]}
                  >
                    <ThemedText type="smallBold">{entry.archived ? `${entry.name} (archived)` : entry.name}</ThemedText>
                  </Pressable>
                );
              })}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked !== null }}
            disabled={blocked !== null}
            onPress={groupChosen}
            style={[styles.button, { backgroundColor: theme.backgroundSelected, opacity: blocked !== null ? 0.5 : 1 }]}
          >
            <ThemedText type="smallBold">Group selected</ThemedText>
          </Pressable>
          {chosen.length > 0 && blocked !== null ? (
            <ThemedText type="small" themeColor="textSecondary" testID="gym-superset-hint">
              {blocked}
            </ThemedText>
          ) : null}
        </>
      ) : null}
      {groups.map((group) => (
        <View key={group} style={styles.row}>
          <ThemedText type="smallBold" style={styles.flex}>
            {supersetLabel(group)}
          </ThemedText>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => {
              void onUngroup(group);
            }}
            style={[styles.button, { backgroundColor: theme.backgroundSelected, opacity: busy ? 0.5 : 1 }]}
          >
            <ThemedText type="smallBold">{ungroupLabel(group)}</ThemedText>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  flex: {
    flex: 1,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  button: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    paddingHorizontal: Spacing.three,
  },
});
