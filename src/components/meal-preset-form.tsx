/**
 * The create form for a meal preset, drawn inside the Meal presets overlay. The user types a name,
 * builds the item list from active custom foods (a food and grams per item), reorders or removes items,
 * and saves. Rules are in `food/meal-preset-form-view-model.ts`; the save goes through the hook
 * (`hooks/use-meal-presets.ts`), which shows the data layer's messages.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { CustomFood } from '@/food/custom-foods';
import type { MealPresetItemInput } from '@/food/presets';
import {
  addDraftItem,
  buildPresetInput,
  type DraftItem,
  moveDraftItem,
  removeDraftItem,
} from '@/food/meal-preset-form-view-model';
import { useTheme } from '@/hooks/use-theme';

type Props = {
  /** Active custom foods to choose from. */
  foods: CustomFood[];
  busy: boolean;
  /** Resolves true when the preset was saved. The form closes then; on false it stays open. */
  onSave: (name: string, items: MealPresetItemInput[]) => Promise<boolean>;
  onCancel: () => void;
};

export function MealPresetForm({ foods, busy, onSave, onCancel }: Props) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gramsText, setGramsText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const addItem = () => {
    const food = foods.find((candidate) => candidate.id === selectedId) ?? null;
    const added = addDraftItem(items, food, gramsText);
    if (!added.ok) {
      setFormError(added.message);
      return;
    }
    setFormError(null);
    setItems(added.value);
    setGramsText('');
  };

  const save = async () => {
    const checked = buildPresetInput(name, items);
    if (!checked.ok) {
      setFormError(checked.message);
      return;
    }
    setFormError(null);
    await onSave(checked.value.name, checked.value.items);
  };

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold">New preset</ThemedText>

      <TextInput
        accessibilityLabel="Preset name"
        placeholder="Name, up to 80 characters"
        placeholderTextColor={theme.textSecondary}
        value={name}
        onChangeText={setName}
        editable={!busy}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
      />

      <ThemedText type="small" themeColor="textSecondary">
        Add items: choose a custom food, then its grams.
      </ThemedText>
      {foods.length === 0 ? (
        <ThemedText themeColor="textSecondary">No custom foods yet. Add a food first to use it in a preset.</ThemedText>
      ) : (
        <View style={styles.chips}>
          {foods.map((food) => {
            const selected = food.id === selectedId;
            return (
              <Pressable
                key={food.id}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy, selected }}
                disabled={busy}
                onPress={() => setSelectedId(food.id)}
                style={[
                  styles.chip,
                  { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement },
                  busy ? styles.disabled : null,
                ]}
              >
                <ThemedText type="small">{food.name}</ThemedText>
              </Pressable>
            );
          })}
        </View>
      )}
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Grams for this item"
          placeholder="Grams, 1 to 5000"
          placeholderTextColor={theme.textSecondary}
          keyboardType="decimal-pad"
          value={gramsText}
          onChangeText={setGramsText}
          editable={!busy}
          style={[styles.input, styles.flex, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
        <Button label="Add item" onPress={addItem} disabled={busy || foods.length === 0} />
      </View>

      <ThemedText type="smallBold">{`Items (${items.length})`}</ThemedText>
      {items.length === 0 ? <ThemedText themeColor="textSecondary">No items yet.</ThemedText> : null}
      {items.map((item, index) => (
        <View key={`${index}-${item.foodId}`} style={styles.card} testID={`draft-item-${index}`}>
          <ThemedText type="small">{`${index + 1}. ${item.foodName}, ${item.grams} g`}</ThemedText>
          <View style={styles.row}>
            <Button
              label="Up"
              onPress={() => setItems(moveDraftItem(items, index, -1))}
              disabled={busy || index === 0}
            />
            <Button
              label="Down"
              onPress={() => setItems(moveDraftItem(items, index, 1))}
              disabled={busy || index === items.length - 1}
            />
            <Button label="Remove" onPress={() => setItems(removeDraftItem(items, index))} disabled={busy} />
          </View>
        </View>
      ))}

      {formError ? (
        <ThemedText type="smallBold" testID="preset-form-error">
          {formError}
        </ThemedText>
      ) : null}

      <View style={styles.row}>
        <Button label="Save preset" onPress={save} disabled={busy} />
        <Button label="Cancel" onPress={onCancel} disabled={busy} />
      </View>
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
});
