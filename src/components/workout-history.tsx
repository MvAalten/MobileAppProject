/**
 * The History screen: past workouts, newest first, one page at a time. Opening one shows its
 * exercises and sets, where a set can be edited or deleted and the whole workout can be deleted
 * after a confirm step. Open workouts are shown read-only (they belong to the Gym tab). Rules are in
 * `workouts/history-view-model.ts`; reads and writes are in `hooks/use-workout-history.ts`.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useWorkoutHistory, type WorkoutHistory as History } from '@/hooks/use-workout-history';
import {
  draftFromSet,
  formatSetLine,
  formatVolume,
  SET_TYPE_LABELS,
  type SetDraft,
  workoutTotals,
} from '@/workouts/gym-view-model';
import {
  historyCounts,
  historyStatus,
  historyTitle,
  workoutChangeBlock,
  workoutDeleteSummary,
} from '@/workouts/history-view-model';
import { SET_RULES, SET_TYPES, type LoggedExercise, type LoggedSet, type SetType, type Workout } from '@/workouts/logging';
import type { WorkoutHistoryItem } from '@/workouts/workout-list';
import { WEIGHT_UNITS, type WeightUnit } from '@/workouts/units';

export function WorkoutHistory({ onBack }: { onBack: () => void }) {
  const history = useWorkoutHistory();
  const detail = history.detail;

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="subtitle" style={styles.centerText}>
            History
          </ThemedText>

          {detail === null ? (
            <Button label="Back to Gym" onPress={onBack} disabled={history.busy} />
          ) : (
            <Button label="Back to history" onPress={history.close} disabled={history.busy} />
          )}

          {!history.ready ? (
            <ThemedText themeColor="textSecondary">Loading…</ThemedText>
          ) : detail !== null ? (
            <WorkoutDetail key={detail.id} workout={detail} history={history} />
          ) : (
            <WorkoutList history={history} />
          )}

          {history.error ? (
            <ThemedText type="smallBold" testID="history-error" style={styles.centerText}>
              {history.error}
            </ThemedText>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function WorkoutList({ history }: { history: History }) {
  if (history.items.length === 0) {
    return <ThemedText themeColor="textSecondary">No past workouts yet.</ThemedText>;
  }
  return (
    <View style={styles.section}>
      {history.items.map((item) => (
        <WorkoutRow key={item.id} item={item} disabled={history.busy} onOpen={() => history.open(item.id)} />
      ))}
      {history.hasMore ? (
        <Button label="Load more" onPress={history.loadMore} disabled={history.busy} />
      ) : null}
    </View>
  );
}

function WorkoutRow({
  item,
  disabled,
  onOpen,
}: {
  item: WorkoutHistoryItem;
  disabled: boolean;
  onOpen: () => void;
}) {
  const names = item.exercises.map((exercise) => (exercise.archived ? `${exercise.name} (archived)` : exercise.name));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onOpen}
      style={styles.card}
    >
      <ThemedText type="smallBold">
        {`${historyTitle(item.startedAt)}${historyStatus(item.finishedAt) === 'open' ? ' · Open' : ''}`}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {historyCounts(item)}
      </ThemedText>
      {names.length > 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          {names.join(', ')}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

function WorkoutDetail({ workout, history }: { workout: Workout; history: History }) {
  const totals = workoutTotals(workout.exercises);
  const block = workoutChangeBlock(workout.finishedAt);
  const locked = block !== null || history.busy;
  const [editing, setEditing] = useState<{ setId: string; draft: SetDraft } | null>(null);
  const [pendingSetDelete, setPendingSetDelete] = useState<string | null>(null);
  const [confirmingWorkoutDelete, setConfirmingWorkoutDelete] = useState(false);

  async function saveEdit() {
    if (!editing) return;
    const saved = await history.saveSet(editing.setId, editing.draft, SET_RULES[editing.draft.setType]);
    if (saved) setEditing(null);
  }

  async function removeSet(setId: string) {
    const deleted = await history.removeSet(setId);
    if (deleted) setPendingSetDelete(null);
  }

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold" style={styles.centerText}>
        {`${historyTitle(workout.startedAt)}${historyStatus(workout.finishedAt) === 'open' ? ' · Open' : ''}`}
      </ThemedText>
      <ThemedText themeColor="textSecondary" style={styles.centerText} testID="history-totals">
        {`${totals.exerciseCount} exercises · ${totals.setCount} sets · ${formatVolume(totals.volumeKg, history.unit)}`}
      </ThemedText>
      {block !== null ? (
        <ThemedText themeColor="textSecondary" style={styles.centerText} testID="history-open-note">
          {block}
        </ThemedText>
      ) : null}

      {workout.exercises.length === 0 ? (
        <ThemedText themeColor="textSecondary" style={styles.centerText}>
          No exercises in this workout.
        </ThemedText>
      ) : null}

      {workout.exercises.map((entry) => (
        <ExerciseBlock
          key={entry.id}
          entry={entry}
          unit={history.unit}
          locked={locked}
          editingSetId={editing?.setId ?? null}
          pendingSetDelete={pendingSetDelete}
          editDraft={editing?.draft ?? null}
          onEdit={(set) => {
            setPendingSetDelete(null);
            setEditing({ setId: set.id, draft: draftFromSet(set, history.unit) });
          }}
          onEditDraft={(draft) => setEditing((current) => (current ? { ...current, draft } : current))}
          onSaveEdit={saveEdit}
          onCancelEdit={() => setEditing(null)}
          onAskDelete={(setId) => setPendingSetDelete(setId)}
          onCancelDelete={() => setPendingSetDelete(null)}
          onConfirmDelete={removeSet}
          busy={history.busy}
        />
      ))}

      {block === null ? (
        confirmingWorkoutDelete ? (
          <View style={styles.card} testID="history-delete-confirm">
            <ThemedText type="smallBold">Delete this workout?</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {workoutDeleteSummary(workout)}
            </ThemedText>
            <Button
              label="Yes, delete this workout"
              onPress={() => history.removeWorkout()}
              disabled={history.busy}
            />
            <Button label="Keep workout" onPress={() => setConfirmingWorkoutDelete(false)} disabled={history.busy} />
          </View>
        ) : (
          <Button label="Delete workout" onPress={() => setConfirmingWorkoutDelete(true)} disabled={history.busy} />
        )
      ) : null}
    </View>
  );
}

function ExerciseBlock({
  entry,
  unit,
  locked,
  editingSetId,
  pendingSetDelete,
  editDraft,
  onEdit,
  onEditDraft,
  onSaveEdit,
  onCancelEdit,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
  busy,
}: {
  entry: LoggedExercise;
  unit: WeightUnit;
  locked: boolean;
  editingSetId: string | null;
  pendingSetDelete: string | null;
  editDraft: SetDraft | null;
  onEdit: (set: LoggedSet) => void;
  onEditDraft: (draft: SetDraft) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onAskDelete: (setId: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (setId: string) => void;
  busy: boolean;
}) {
  return (
    <View style={styles.card}>
      <ThemedText type="smallBold">{entry.archived ? `${entry.name} (archived)` : entry.name}</ThemedText>
      {entry.sets.map((set, index) => {
        if (set.id === editingSetId && editDraft) {
          return (
            <SetForm
              key={set.id}
              draft={editDraft}
              onChange={onEditDraft}
              onSave={onSaveEdit}
              onCancel={onCancelEdit}
              busy={busy}
            />
          );
        }
        const confirming = pendingSetDelete === set.id;
        return (
          <View key={set.id} style={styles.card}>
            <ThemedText type="small" themeColor="textSecondary">
              {`${index + 1}. ${formatSetLine(set, unit)}`}
            </ThemedText>
            {confirming ? (
              <View style={styles.row}>
                <ThemedText type="small">Delete this set?</ThemedText>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => onConfirmDelete(set.id)}
                  style={styles.linkButton}
                >
                  <ThemedText type="smallBold">Yes, delete</ThemedText>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={busy} onPress={onCancelDelete} style={styles.linkButton}>
                  <ThemedText type="smallBold">Keep</ThemedText>
                </Pressable>
              </View>
            ) : (
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: locked }}
                  disabled={locked}
                  onPress={() => onEdit(set)}
                  style={styles.linkButton}
                >
                  <ThemedText type="smallBold">Edit</ThemedText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: locked }}
                  disabled={locked}
                  onPress={() => onAskDelete(set.id)}
                  style={styles.linkButton}
                >
                  <ThemedText type="smallBold">Delete</ThemedText>
                </Pressable>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

function SetForm({
  draft,
  onChange,
  onSave,
  onCancel,
  busy,
}: {
  draft: SetDraft;
  onChange: (next: SetDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const theme = useTheme();
  const rule = SET_RULES[draft.setType];
  const inputStyle = [styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }];
  return (
    <View style={styles.card} testID="history-edit-form">
      <View style={styles.chips}>
        {SET_TYPES.map((setType: SetType) => (
          <Chip
            key={setType}
            label={SET_TYPE_LABELS[setType]}
            selected={setType === draft.setType}
            disabled={busy}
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
            editable={!busy}
            onChangeText={(weight) => onChange({ ...draft, weight })}
            style={[inputStyle, styles.flex]}
          />
          <View style={styles.chips}>
            {WEIGHT_UNITS.map((choice) => (
              <Chip
                key={choice}
                label={choice}
                selected={choice === draft.unit}
                disabled={busy}
                // Only this set's unit changes here; the display preference is not touched.
                onPress={() => onChange({ ...draft, unit: choice })}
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
          editable={!busy}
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
          editable={!busy}
          onChangeText={(durationSeconds) => onChange({ ...draft, durationSeconds })}
          style={inputStyle}
        />
      ) : null}
      <Button label="Save changes" onPress={onSave} disabled={busy} />
      <Button label="Cancel" onPress={onCancel} disabled={busy} />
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

function Chip({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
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
    gap: Spacing.two,
    paddingVertical: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexWrap: 'wrap',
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
