/**
 * The list of past workouts for "Copy from a past workout". Newest first, one page of 20 at a time
 * ("Load more"). Tapping a row copies that workout into a new open workout. Labels are in
 * `workouts/copy-view-model.ts`; the read and the copy are in `hooks/use-workout-copy.ts`.
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { copyRowCounts, copyRowTitle } from '@/workouts/copy-view-model';
import type { WorkoutHistoryItem } from '@/workouts/workout-list';

export function WorkoutCopyPicker({
  items,
  hasMore,
  busy,
  onCopy,
  onLoadMore,
  onClose,
}: {
  items: WorkoutHistoryItem[];
  hasMore: boolean;
  busy: boolean;
  onCopy: (item: WorkoutHistoryItem) => void;
  onLoadMore: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.card} testID="copy-picker">
      <ThemedText type="smallBold">Copy from a past workout</ThemedText>
      {items.length === 0 && !busy ? (
        <ThemedText themeColor="textSecondary">No past workouts yet.</ThemedText>
      ) : null}
      {items.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={`Copy workout from ${copyRowTitle(item)}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onCopy(item)}
          style={[styles.row, { backgroundColor: theme.backgroundElement, opacity: busy ? 0.5 : 1 }]}
        >
          <ThemedText type="smallBold">{copyRowTitle(item)}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {copyRowCounts(item)}
          </ThemedText>
          {item.exercises.length > 0 ? (
            <ThemedText type="small" themeColor="textSecondary">
              {item.exercises.map((exercise) => (exercise.archived ? `${exercise.name} (archived)` : exercise.name)).join(', ')}
            </ThemedText>
          ) : null}
        </Pressable>
      ))}
      {hasMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onLoadMore}
          style={styles.linkButton}
        >
          <ThemedText type="smallBold">Load more</ThemedText>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.linkButton}>
        <ThemedText type="smallBold">Close</ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.two,
    paddingVertical: Spacing.two,
  },
  row: {
    gap: 2,
    padding: Spacing.two,
    borderRadius: 8,
  },
  linkButton: {
    paddingVertical: 6,
  },
});
