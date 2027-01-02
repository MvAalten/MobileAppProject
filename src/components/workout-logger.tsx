/**
 * The Gym tab: start or resume the open workout, add exercises from the library, log sets and
 * finish. Each saved set is its own write and starts the rest timer. Rules and formatting are in
 * `workouts/gym-view-model.ts`; reads and writes are in `hooks/use-workout-logger.ts`.
 */
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RestTimer } from '@/components/rest-timer';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { WorkoutCopyPicker } from '@/components/workout-copy-picker';
import { WorkoutHistory } from '@/components/workout-history';
import { WorkoutProgress } from '@/components/workout-progress';
import { WorkoutSuperset } from '@/components/workout-superset';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import type { Exercise } from '@/exercises';
import { useTheme } from '@/hooks/use-theme';
import { useWorkoutCopy } from '@/hooks/use-workout-copy';
import { useWorkoutLogger } from '@/hooks/use-workout-logger';
import {
  emptyDraft,
  filterExercises,
  formatSetLine,
  formatVolume,
  SET_TYPE_LABELS,
  type SetDraft,
  workoutTotals,
} from '@/workouts/gym-view-model';
import { SET_RULES, SET_TYPES, type LoggedExercise, type SetType, type Workout } from '@/workouts/logging';
import { copyBlockReason } from '@/workouts/copy-view-model';
import { supersetLabel } from '@/workouts/superset-view-model';
import type { WorkoutHistoryItem } from '@/workouts/workout-list';
import { WEIGHT_UNITS, type WeightUnit } from '@/workouts/units';

function clock(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function WorkoutLogger() {
  const logger = useWorkoutLogger();
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SetDraft | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  /** The History screen is drawn over the Gym screen. The Gym screen stays mounted, so its state is kept. */
  const [historyOpen, setHistoryOpen] = useState(false);
  /** The Progress screen is drawn over the Gym screen the same way. */
  const [progressOpen, setProgressOpen] = useState(false);

  const copy = useWorkoutCopy();

  const workout = logger.workout;
  const activeEntry = workout?.exercises.find((entry) => entry.id === activeEntryId) ?? null;
  /** The entry the form is for right now. A read that finishes for an older entry is dropped. */
  const selectedRef = useRef<string | null>(null);

  /** A copy creates a new open workout, so it is only offered when none is open. */
  const copyBlock = copyBlockReason({ openWorkoutId: workout?.id ?? null, busy: false });
  const copyDisabled = copyBlock !== null || logger.busy || copy.busy;

  async function copyPicked(item: WorkoutHistoryItem) {
    const copied = await copy.copyFrom(item, workout?.id ?? null);
    if (copied) await logger.reload();
  }

  async function openEntry(entry: LoggedExercise) {
    selectedRef.current = entry.id;
    setActiveEntryId(entry.id);
    setDraft(null);
    const next = await logger.draftForEntry(entry);
    if (selectedRef.current !== entry.id) return;
    setDraft(next ?? emptyDraft(logger.unit));
  }

  async function save() {
    const entryId = activeEntryId;
    if (!entryId || !draft) return;
    const next = await logger.saveSet(entryId, draft, SET_RULES[draft.setType]);
    if (next && selectedRef.current === entryId) setDraft(next);
  }

  async function addExercise(exerciseId: string) {
    await logger.addExercise(exerciseId);
    setPicking(false);
    setQuery('');
  }

  async function finish() {
    const done = await logger.finish();
    if (!done) return;
    selectedRef.current = null;
    setActiveEntryId(null);
    setDraft(null);
    setPicking(false);
  }

  return (
    <>
      <ThemedView style={[styles.container, (historyOpen || progressOpen) && styles.hidden]}>
        <SafeAreaView style={styles.safeArea}>
          <ScrollView contentContainerStyle={styles.content}>
            <ThemedText type="subtitle" style={styles.centerText}>
              Gym
            </ThemedText>
            <View style={styles.row}>
              <Button label="History" onPress={() => setHistoryOpen(true)} disabled={logger.busy} />
              <Button label="Progress" onPress={() => setProgressOpen(true)} disabled={logger.busy} />
            </View>

            {!logger.ready ? (
              <ThemedText themeColor="textSecondary">Loading…</ThemedText>
            ) : workout === null ? (
              <Button label="Start workout" onPress={logger.startOrResume} disabled={logger.busy || copy.busy} />
            ) : (
              <WorkoutBody
                workout={workout}
                unit={logger.unit}
                restSignal={logger.restSignal}
                activeEntryId={activeEntryId}
                busy={logger.busy}
                onOpenEntry={openEntry}
                onFinish={finish}
                onGroup={logger.groupSuperset}
                onUngroup={logger.ungroupSuperset}
              />
            )}

            {logger.error ? (
              <ThemedText type="smallBold" testID="gym-error" style={styles.centerText}>
                {logger.error}
              </ThemedText>
            ) : null}

            {logger.ready ? (
              <View style={styles.section}>
                {workout === null && copy.pickerOpen ? (
                  <WorkoutCopyPicker
                    items={copy.items}
                    hasMore={copy.hasMore}
                    busy={copy.busy || logger.busy}
                    onCopy={copyPicked}
                    onLoadMore={copy.loadMore}
                    onClose={copy.closePicker}
                  />
                ) : (
                  <>
                    <Button
                      label="Copy from a past workout"
                      onPress={() => copy.openPicker(workout?.id ?? null)}
                      disabled={copyDisabled}
                    />
                    {copyBlock !== null ? (
                      <ThemedText themeColor="textSecondary" style={styles.centerText} testID="gym-copy-blocked">
                        {copyBlock}
                      </ThemedText>
                    ) : null}
                  </>
                )}
                {copy.message ? (
                  <ThemedText type="smallBold" testID="gym-copy-message" style={styles.centerText}>
                    {copy.message}
                  </ThemedText>
                ) : null}
                {copy.error ? (
                  <ThemedText type="smallBold" testID="gym-copy-error" style={styles.centerText}>
                    {copy.error}
                  </ThemedText>
                ) : null}
              </View>
            ) : null}

            {workout !== null ? (
              <View style={styles.section}>
                {picking ? (
                  <ExercisePicker
                    library={logger.library}
                    query={query}
                    onQuery={setQuery}
                    onPick={addExercise}
                    onClose={() => setPicking(false)}
                  />
                ) : (
                  <Button label="Add exercise" onPress={() => setPicking(true)} disabled={logger.busy} />
                )}
              </View>
            ) : null}

            {workout !== null && activeEntry && draft ? (
              <SetForm
                key={activeEntry.id}
                draft={draft}
                onChange={setDraft}
                onUnitChange={logger.changeUnit}
                onSave={save}
                busy={logger.busy}
                exerciseName={activeEntry.name}
              />
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </ThemedView>
      {historyOpen ? <WorkoutHistory onBack={() => setHistoryOpen(false)} /> : null}
      {progressOpen ? <WorkoutProgress onBack={() => setProgressOpen(false)} /> : null}
    </>
  );
}

function WorkoutBody({
  workout,
  unit,
  restSignal,
  activeEntryId,
  busy,
  onOpenEntry,
  onFinish,
  onGroup,
  onUngroup,
}: {
  workout: Workout;
  unit: WeightUnit;
  restSignal: number;
  activeEntryId: string | null;
  busy: boolean;
  onOpenEntry: (entry: LoggedExercise) => void;
  onFinish: () => void;
  onGroup: (workoutExerciseIds: string[]) => Promise<boolean>;
  onUngroup: (group: number) => Promise<boolean>;
}) {
  const totals = workoutTotals(workout.exercises);
  return (
    <View style={styles.section}>
      <ThemedText themeColor="textSecondary" style={styles.centerText} testID="gym-totals">
        {`Started ${clock(workout.startedAt)} · ${totals.exerciseCount} exercises · ${totals.setCount} sets · ${formatVolume(totals.volumeKg, unit)}`}
      </ThemedText>
      <RestTimer startSignal={restSignal} />
      {workout.exercises.length === 0 ? (
        <ThemedText themeColor="textSecondary" style={styles.centerText}>
          No exercises yet. Add one to start logging sets.
        </ThemedText>
      ) : null}
      {workout.exercises.map((entry) => (
        <View key={entry.id} style={styles.card}>
          {entry.supersetGroup !== null ? (
            <ThemedText type="small" themeColor="textSecondary" testID="gym-superset-label">
              {supersetLabel(entry.supersetGroup)}
            </ThemedText>
          ) : null}
          <ThemedText type="smallBold">
            {entry.archived ? `${entry.name} (archived)` : entry.name}
          </ThemedText>
          {entry.sets.map((set, index) => (
            <ThemedText key={set.id} type="small" themeColor="textSecondary">
              {`${index + 1}. ${formatSetLine(set, unit)}`}
            </ThemedText>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: entry.id === activeEntryId }}
            onPress={() => onOpenEntry(entry)}
            style={styles.linkButton}
          >
            <ThemedText type="smallBold">{entry.id === activeEntryId ? 'Logging' : 'Log a set'}</ThemedText>
          </Pressable>
        </View>
      ))}
      <WorkoutSuperset entries={workout.exercises} busy={busy} onGroup={onGroup} onUngroup={onUngroup} />
      <Button label="Finish workout" onPress={onFinish} disabled={busy} />
    </View>
  );
}

function ExercisePicker({
  library,
  query,
  onQuery,
  onPick,
  onClose,
}: {
  library: Exercise[];
  query: string;
  onQuery: (value: string) => void;
  onPick: (exerciseId: string) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const matches = filterExercises(library, query);
  return (
    <View style={styles.card}>
      <TextInput
        accessibilityLabel="Search exercises"
        placeholder="Search exercises"
        placeholderTextColor={theme.textSecondary}
        value={query}
        onChangeText={onQuery}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
      />
      {matches.map((exercise) => (
        <Pressable
          key={exercise.id}
          accessibilityRole="button"
          onPress={() => onPick(exercise.id)}
          style={styles.linkButton}
        >
          <ThemedText>{exercise.name}</ThemedText>
        </Pressable>
      ))}
      {matches.length === 0 ? <ThemedText themeColor="textSecondary">No exercise matches.</ThemedText> : null}
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.linkButton}>
        <ThemedText type="smallBold">Close</ThemedText>
      </Pressable>
    </View>
  );
}

function SetForm({
  draft,
  onChange,
  onUnitChange,
  onSave,
  busy,
  exerciseName,
}: {
  draft: SetDraft;
  onChange: (next: SetDraft) => void;
  /** Also stores the choice as the weight-unit preference. */
  onUnitChange: (unit: WeightUnit) => void;
  onSave: () => void;
  busy: boolean;
  exerciseName: string;
}) {
  const theme = useTheme();
  const rule = SET_RULES[draft.setType];
  const inputStyle = [styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }];
  return (
    <View style={styles.card}>
      <ThemedText type="smallBold">{`Set for ${exerciseName}`}</ThemedText>
      <View style={styles.chips}>
        {SET_TYPES.map((setType: SetType) => (
          <Chip
            key={setType}
            label={SET_TYPE_LABELS[setType]}
            selected={setType === draft.setType}
            onPress={() => onChange({ ...draft, setType })}
          />
        ))}
      </View>
      {rule.weight !== 'forbidden' ? (
        <View style={styles.row}>
          <TextInput
            accessibilityLabel="Weight"
            placeholder="Weight"
            placeholderTextColor={theme.textSecondary}
            keyboardType="decimal-pad"
            value={draft.weight}
            onChangeText={(weight) => onChange({ ...draft, weight })}
            style={[inputStyle, styles.flex]}
          />
          <View style={styles.chips}>
            {WEIGHT_UNITS.map((choice) => (
              <Chip
                key={choice}
                label={choice}
                selected={choice === draft.unit}
                onPress={() => {
                  onChange({ ...draft, unit: choice });
                  onUnitChange(choice);
                }}
              />
            ))}
          </View>
        </View>
      ) : null}
      {rule.reps !== 'forbidden' ? (
        <TextInput
          accessibilityLabel="Reps"
          placeholder="Reps"
          placeholderTextColor={theme.textSecondary}
          keyboardType="number-pad"
          value={draft.reps}
          onChangeText={(reps) => onChange({ ...draft, reps })}
          style={inputStyle}
        />
      ) : null}
      {rule.duration !== 'forbidden' ? (
        <TextInput
          accessibilityLabel="Duration in seconds"
          placeholder="Duration (seconds)"
          placeholderTextColor={theme.textSecondary}
          keyboardType="number-pad"
          value={draft.durationSeconds}
          onChangeText={(durationSeconds) => onChange({ ...draft, durationSeconds })}
          style={inputStyle}
        />
      ) : null}
      <Button label="Save set" onPress={onSave} disabled={busy} />
    </View>
  );
}

function Button({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, { backgroundColor: theme.backgroundSelected, opacity: disabled ? 0.5 : 1 }]}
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
  hidden: {
    display: 'none',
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
    gap: Spacing.two,
    paddingVertical: Spacing.two,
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
  centerText: {
    textAlign: 'center',
  },
});
