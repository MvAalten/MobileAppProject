/**
 * The create and edit form for one custom food: name, optional barcode, and the per-100 g values. An
 * empty nutrient field is saved as "not given" (NULL), never as zero. The rules (parsing, the macro
 * sum, the barcode check) are in `food/custom-food-form-view-model.ts`; the save is in
 * `hooks/use-custom-foods.ts`. Nothing here touches the database or the device.
 */
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { CustomFood, CustomFoodInput } from '@/food/custom-foods';
import {
  buildCustomFoodInput,
  type CustomFoodDraft,
  draftFromFood,
  EMPTY_DRAFT,
} from '@/food/custom-food-form-view-model';

type Props = {
  /** The food being edited, or null for a new food. */
  food: CustomFood | null;
  busy: boolean;
  /** Resolves true when the food was saved. The form stays open when it resolves false. */
  onSave: (input: CustomFoodInput) => Promise<boolean>;
  onCancel: () => void;
};

export function CustomFoodForm({ food, busy, onSave, onCancel }: Props) {
  const theme = useTheme();
  const [draft, setDraft] = useState<CustomFoodDraft>(() => (food ? draftFromFood(food) : EMPTY_DRAFT));
  const [formError, setFormError] = useState<string | null>(null);
  /** Set on the first tap, so a second tap before the screen re-renders cannot start another save. */
  const submitting = useRef(false);

  const set = (field: keyof CustomFoodDraft) => (text: string) => setDraft((current) => ({ ...current, [field]: text }));

  const save = async () => {
    if (submitting.current || busy) return;
    const checked = buildCustomFoodInput(draft);
    if (!checked.ok) {
      setFormError(checked.message);
      return;
    }
    setFormError(null);
    submitting.current = true;
    try {
      await onSave(checked.value);
    } finally {
      submitting.current = false;
    }
  };

  const nutrientField = (field: keyof CustomFoodDraft, label: string, unit: string) => (
    <View style={styles.field} key={field}>
      <ThemedText type="small">{`${label} (${unit} per 100 g)`}</ThemedText>
      <TextInput
        accessibilityLabel={`${label} per 100 grams`}
        placeholder="Not given"
        placeholderTextColor={theme.textSecondary}
        keyboardType="decimal-pad"
        value={draft[field]}
        onChangeText={set(field)}
        editable={!busy}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
      />
    </View>
  );

  return (
    <View style={styles.section}>
      <ThemedText type="smallBold">{food ? 'Edit food' : 'New food'}</ThemedText>

      <View style={styles.field}>
        <ThemedText type="small">Name</ThemedText>
        <TextInput
          accessibilityLabel="Food name"
          placeholder="For example: Oats, rolled"
          placeholderTextColor={theme.textSecondary}
          value={draft.name}
          onChangeText={set('name')}
          editable={!busy}
          maxLength={200}
          style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
      </View>

      <View style={styles.field}>
        <ThemedText type="small">Barcode (optional)</ThemedText>
        <TextInput
          accessibilityLabel="Barcode, digits only"
          placeholder="Leave empty if the food has none"
          placeholderTextColor={theme.textSecondary}
          keyboardType="number-pad"
          value={draft.barcode}
          onChangeText={set('barcode')}
          editable={!busy}
          style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
      </View>

      <ThemedText type="small" themeColor="textSecondary">
        Enter the values from the label per 100 g. Leave a field empty if the label does not give it: an
        empty field is saved as not given, not as zero.
      </ThemedText>

      {nutrientField('kcal', 'Energy', 'kcal')}
      {nutrientField('proteinG', 'Protein', 'g')}
      {nutrientField('carbsG', 'Carbohydrate', 'g')}
      {nutrientField('fatG', 'Fat', 'g')}
      {nutrientField('fibreG', 'Fibre', 'g')}

      <ThemedText type="small" themeColor="textSecondary">
        Protein, carbohydrate, fat and fibre together may not exceed 100 g per 100 g.
      </ThemedText>

      {formError ? (
        <ThemedText type="smallBold" testID="custom-food-form-error">
          {formError}
        </ThemedText>
      ) : null}

      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={save}
          style={[styles.button, { backgroundColor: theme.backgroundSelected, opacity: busy ? 0.5 : 1 }]}
        >
          <ThemedText type="smallBold">{food ? 'Save changes' : 'Save food'}</ThemedText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onCancel}
          style={[styles.button, { backgroundColor: theme.backgroundElement, opacity: busy ? 0.5 : 1 }]}
        >
          <ThemedText type="smallBold">Cancel</ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.two,
  },
  field: {
    gap: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexWrap: 'wrap',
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
