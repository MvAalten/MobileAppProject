/**
 * The Food tab: one day of the food diary. Shows the day's entries and kcal total, the calorie goal
 * and how the day compares with it, and forms to set or clear the goal, log a custom food by grams,
 * and delete one entry. Rules are in `food/food-day-view-model.ts`; reads and writes are in
 * `hooks/use-food-day.ts`. Nothing here reads the database or the device directly.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CopyFromDay } from '@/components/copy-from-day';
import { CustomFoods } from '@/components/custom-foods';
import { MealPresets } from '@/components/meal-presets';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useFoodDay, type FoodDayState } from '@/hooks/use-food-day';
import { useTheme } from '@/hooks/use-theme';
import {
  checkGoalInput,
  checkGramsInput,
  entryKcalText,
  goalText,
  statusSentence,
  totalText,
} from '@/food/food-day-view-model';

export function FoodDay() {
  const food = useFoodDay();
  /** The Custom foods and Meal presets screens are drawn over the Food tab. The Food tab stays mounted, so its state is kept. */
  const [customOpen, setCustomOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  /** Copy from another day is drawn over the Food tab too, and appends to the shown day. */
  const [copyOpen, setCopyOpen] = useState(false);
  const overlayOpen = customOpen || presetsOpen || copyOpen;

  /** Closing the custom foods screen re-reads the food list, so the add form shows its changes. */
  const closeCustom = () => {
    setCustomOpen(false);
    void food.refresh();
  };

  /** Closing meal presets re-reads the shown day, since a logged preset adds entries to it. */
  const closePresets = () => {
    setPresetsOpen(false);
    void food.refresh();
  };

  /** Closing copy re-reads the shown day, since a copy adds entries to it. */
  const closeCopy = () => {
    setCopyOpen(false);
    void food.refresh();
  };

  return (
    <>
      <ThemedView style={[styles.container, overlayOpen && styles.hidden]}>
        <SafeAreaView style={styles.safeArea}>
          <ScrollView contentContainerStyle={styles.content}>
            <ThemedText type="subtitle" style={styles.centerText}>
              Food
            </ThemedText>

            <DayNav food={food} />

            <View style={styles.row}>
              <Button label="Copy from another day" onPress={() => setCopyOpen(true)} disabled={food.busy || !food.ready} />
            </View>

            <View style={styles.row}>
              <Button label="Custom foods" onPress={() => setCustomOpen(true)} disabled={food.busy} />
              <Button label="Meal presets" onPress={() => setPresetsOpen(true)} disabled={food.busy} />
            </View>

            {/* If the day did not load, the sections are hidden: an unknown day is not an empty day. */}
            {!food.ready ? (
              <ThemedText themeColor="textSecondary">Loading…</ThemedText>
            ) : food.view === null ? null : (
              <>
                <GoalSection food={food} />
                <EntriesSection food={food} />
                <AddEntrySection food={food} />
              </>
            )}

            {food.error ? (
              <ThemedText type="smallBold" testID="food-error" style={styles.centerText}>
                {food.error}
              </ThemedText>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </ThemedView>
      {customOpen ? <CustomFoods onBack={closeCustom} /> : null}
      {presetsOpen ? <MealPresets day={food.day} onBack={closePresets} /> : null}
      {copyOpen ? <CopyFromDay toDay={food.day} onBack={closeCopy} /> : null}
    </>
  );
}

function DayNav({ food }: { food: FoodDayState }) {
  return (
    <View style={styles.row}>
      <Button label="Previous day" onPress={food.previousDay} disabled={food.busy || !food.ready} />
      <ThemedText type="smallBold" testID="food-day" style={styles.flex}>
        {food.day}
      </ThemedText>
      <Button label="Next day" onPress={food.nextDay} disabled={food.busy || !food.ready} />
    </View>
  );
}

function GoalSection({ food }: { food: FoodDayState }) {
  const theme = useTheme();
  const [goalInput, setGoalInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const goal = food.status?.goalKcal ?? null;
  const status = food.status;

  const save = async () => {
    const checked = checkGoalInput(goalInput);
    if (!checked.ok) {
      setFormError(checked.message);
      return;
    }
    setFormError(null);
    if (await food.setGoal(checked.value)) setGoalInput('');
  };

  const clear = async () => {
    setFormError(null);
    await food.clearGoal();
  };

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold" testID="food-goal">
        {goalText(goal)}
      </ThemedText>
      {status ? (
        <ThemedText testID="food-status">{statusSentence(status)}</ThemedText>
      ) : null}
      {/* Before the day is loaded (or if its read failed) the total is unknown, not an entry with no kcal. */}
      <ThemedText testID="food-total">
        {food.view ? totalText(food.view.totals.kcal.total) : 'Total not loaded.'}
      </ThemedText>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Calorie goal in kcal"
          placeholder="Goal in kcal, 500 to 10000"
          placeholderTextColor={theme.textSecondary}
          keyboardType="number-pad"
          value={goalInput}
          onChangeText={setGoalInput}
          editable={!food.busy}
          style={[styles.input, styles.flex, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
        <Button label="Set goal" onPress={save} disabled={food.busy} />
        <Button label="Clear goal" onPress={clear} disabled={food.busy || goal === null} />
      </View>
      {formError ? (
        <ThemedText type="smallBold" testID="goal-form-error">
          {formError}
        </ThemedText>
      ) : null}
    </View>
  );
}

function EntriesSection({ food }: { food: FoodDayState }) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const entries = food.view?.entries ?? [];

  const confirmDelete = async (id: string) => {
    setPendingId(null);
    await food.removeEntry(id);
  };

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold">Entries</ThemedText>
      {entries.length === 0 ? (
        <ThemedText themeColor="textSecondary">Nothing logged for this day.</ThemedText>
      ) : null}
      {entries.map((entry) => (
        <View key={entry.id} style={styles.card}>
          <ThemedText type="smallBold">{entry.foodName ?? 'Food no longer available'}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {`${entry.grams} g · ${entryKcalText(entry.kcal)}`}
          </ThemedText>
          {pendingId === entry.id ? (
            <View>
              <ThemedText type="small" themeColor="textSecondary">
                Delete this entry permanently? This cannot be undone.
              </ThemedText>
              <View style={styles.row}>
                <Button label="Delete permanently" onPress={() => confirmDelete(entry.id)} disabled={food.busy} />
                <Button label="Cancel" onPress={() => setPendingId(null)} disabled={food.busy} />
              </View>
            </View>
          ) : (
            <View style={styles.row}>
              <Button label="Delete entry" onPress={() => setPendingId(entry.id)} disabled={food.busy} />
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

function AddEntrySection({ food }: { food: FoodDayState }) {
  const theme = useTheme();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gramsText, setGramsText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const add = async () => {
    if (selectedId === null) {
      setFormError('Choose a food first.');
      return;
    }
    const checked = checkGramsInput(gramsText);
    if (!checked.ok) {
      setFormError(checked.message);
      return;
    }
    setFormError(null);
    if (await food.addEntry(selectedId, checked.value)) setGramsText('');
  };

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold">Add to this day</ThemedText>
      {food.foods.length === 0 ? (
        <ThemedText themeColor="textSecondary">No custom foods yet. Add a food first to log it here.</ThemedText>
      ) : (
        <View style={styles.chips}>
          {food.foods.map((item) => {
            const selected = item.id === selectedId;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ disabled: food.busy, selected }}
                disabled={food.busy}
                onPress={() => setSelectedId(item.id)}
                style={[
                  styles.chip,
                  { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement },
                  food.busy ? styles.disabled : null,
                ]}
              >
                <ThemedText type="small">{item.name}</ThemedText>
              </Pressable>
            );
          })}
        </View>
      )}
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Grams"
          placeholder="Grams, 1 to 5000"
          placeholderTextColor={theme.textSecondary}
          keyboardType="decimal-pad"
          value={gramsText}
          onChangeText={setGramsText}
          editable={!food.busy}
          style={[styles.input, styles.flex, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
        <Button label="Add to diary" onPress={add} disabled={food.busy || food.foods.length === 0} />
      </View>
      {formError ? (
        <ThemedText type="smallBold" testID="add-form-error">
          {formError}
        </ThemedText>
      ) : null}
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
  disabled: {
    opacity: 0.5,
  },
  hidden: {
    display: 'none',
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
  centerText: {
    textAlign: 'center',
  },
});
