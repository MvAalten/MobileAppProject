/**
 * The Progress screen: pick an exercise from the library, see its personal records, and see its
 * progress series for one metric as a list of bars with dates. Read-only. Rules are in
 * `workouts/progress-view-model.ts`; reads are in `hooks/use-workout-progress.ts`.
 */
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useWorkoutProgress, type WorkoutProgress as Progress } from '@/hooks/use-workout-progress';
import { filterExercises } from '@/workouts/gym-view-model';
import {
  hasNoRecords,
  NO_WORKING_SETS_TEXT,
  noSeriesText,
  PROGRESS_METRICS,
  formatRecordLine,
  RECORD_ROWS,
  seriesRows,
} from '@/workouts/progress-view-model';
import type { ProgressMetric } from '@/workouts/records';
import type { WeightUnit } from '@/workouts/units';

export function WorkoutProgress({ onBack }: { onBack: () => void }) {
  const progress = useWorkoutProgress();
  const selected = progress.library.find((exercise) => exercise.id === progress.exerciseId) ?? null;

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="subtitle" style={styles.centerText}>
            Progress
          </ThemedText>
          <Button label="Back to Gym" onPress={onBack} />

          {!progress.ready ? (
            <ThemedText themeColor="textSecondary">Loading…</ThemedText>
          ) : selected === null ? (
            <ExerciseChooser
              library={progress.library}
              libraryFailed={progress.error !== null}
              query={progress.query}
              onQuery={progress.setQuery}
              onPick={progress.selectExercise}
            />
          ) : (
            <View style={styles.section}>
              <ThemedText type="smallBold" style={styles.centerText} testID="progress-exercise">
                {selected.archived ? `${selected.name} (archived)` : selected.name}
              </ThemedText>
              <Button label="Choose another exercise" onPress={progress.clearExercise} />
              <ExerciseProgress
                progress={progress}
                unit={progress.unit}
                metric={progress.metric}
                onMetric={progress.selectMetric}
              />
            </View>
          )}

          {progress.error ? (
            <ThemedText type="smallBold" testID="progress-error" style={styles.centerText}>
              {progress.error}
            </ThemedText>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function ExerciseChooser({
  library,
  libraryFailed,
  query,
  onQuery,
  onPick,
}: {
  library: Progress['library'];
  /** A failed library read is shown as the error, not as an empty library. */
  libraryFailed: boolean;
  query: string;
  onQuery: (value: string) => void;
  onPick: (exerciseId: string) => void;
}) {
  const theme = useTheme();
  const matches = filterExercises(library, query);
  return (
    <View style={styles.section}>
      <TextInput
        accessibilityLabel="Search exercises"
        placeholder="Search exercises"
        placeholderTextColor={theme.textSecondary}
        value={query}
        onChangeText={onQuery}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
      />
      {library.length === 0 ? (
        libraryFailed ? null : <ThemedText themeColor="textSecondary">No exercises in the library yet.</ThemedText>
      ) : matches.length === 0 ? (
        <ThemedText themeColor="textSecondary">No exercise matches.</ThemedText>
      ) : (
        matches.map((exercise) => (
          <Pressable
            key={exercise.id}
            accessibilityRole="button"
            onPress={() => onPick(exercise.id)}
            style={styles.linkButton}
          >
            <ThemedText>{exercise.name}</ThemedText>
          </Pressable>
        ))
      )}
    </View>
  );
}

function ExerciseProgress({
  progress,
  unit,
  metric,
  onMetric,
}: {
  progress: Progress;
  unit: WeightUnit;
  metric: ProgressMetric;
  onMetric: (metric: ProgressMetric) => void;
}) {
  const theme = useTheme();
  const result = progress.result;
  if (result === null) {
    return progress.error ? null : <ThemedText themeColor="textSecondary">Loading…</ThemedText>;
  }

  const records = result.records;
  const noRecords = hasNoRecords(records);
  const rows = seriesRows(result.series, unit, result.metric);

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold">Personal records</ThemedText>
      {noRecords ? (
        <ThemedText themeColor="textSecondary" testID="progress-no-sets">
          {NO_WORKING_SETS_TEXT}
        </ThemedText>
      ) : (
        RECORD_ROWS.map((row) => {
          const line = formatRecordLine(row.key, records[row.key], unit);
          return (
            <View key={row.key} style={styles.card} testID={`progress-record-${row.key}`}>
              <ThemedText type="small" themeColor="textSecondary">
                {row.label}
              </ThemedText>
              {line === null ? (
                <ThemedText themeColor="textSecondary">None yet</ThemedText>
              ) : (
                <>
                  <ThemedText type="smallBold">{line.value}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {line.detail}
                  </ThemedText>
                </>
              )}
            </View>
          );
        })
      )}

      <ThemedText type="smallBold">Progress</ThemedText>
      <View style={styles.chips}>
        {PROGRESS_METRICS.map((entry) => (
          <Chip
            key={entry.metric}
            label={entry.label}
            selected={entry.metric === metric}
            onPress={() => onMetric(entry.metric)}
          />
        ))}
      </View>
      {rows.length === 0 ? (
        <ThemedText themeColor="textSecondary" testID="progress-series-empty">
          {noSeriesText(metric)}
        </ThemedText>
      ) : (
        <View style={styles.section} testID="progress-series">
          {rows.map((row) => (
            <View key={row.key} style={styles.seriesRow}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.seriesDate}>
                {row.date}
              </ThemedText>
              <View style={[styles.barTrack, { backgroundColor: theme.backgroundElement }]}>
                <View style={[styles.bar, { width: `${row.percent}%`, backgroundColor: theme.textSecondary }]} />
              </View>
              <ThemedText type="small" style={styles.seriesValue}>
                {row.value}
              </ThemedText>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.button, { backgroundColor: theme.backgroundSelected }]}
    >
      <ThemedText type="smallBold">{label}</ThemedText>
    </Pressable>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement }]}
    >
      <ThemedText type="smallBold">{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  safeArea: {
    flex: 1,
    maxWidth: MaxContentWidth,
  },
  content: {
    flexGrow: 1,
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.three,
  },
  section: {
    gap: Spacing.two,
  },
  card: {
    gap: Spacing.one,
    paddingVertical: Spacing.one,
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
  input: {
    minHeight: 44,
    paddingHorizontal: Spacing.two,
    borderRadius: 8,
    fontSize: 16,
  },
  button: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    paddingHorizontal: Spacing.three,
  },
  linkButton: {
    paddingVertical: 6,
  },
  seriesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  seriesDate: {
    width: 90,
  },
  barTrack: {
    flex: 1,
    height: 12,
    borderRadius: 6,
  },
  bar: {
    height: 12,
    borderRadius: 6,
  },
  seriesValue: {
    width: 110,
    textAlign: 'right',
  },
  centerText: {
    textAlign: 'center',
  },
});
