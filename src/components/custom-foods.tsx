/**
 * The Custom foods screen, drawn over the Food tab (like History and Progress over the Gym tab). It
 * lists the custom foods with a name filter, shows archived foods only on request (with an archived
 * tag), and opens the create and edit form. Archive asks for a confirm step that says what archiving
 * does. Rules are in `food/custom-food-form-view-model.ts`; reads and writes are in
 * `hooks/use-custom-foods.ts`.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CustomFoodForm } from '@/components/custom-food-form';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import type { CustomFood, CustomFoodInput } from '@/food/custom-foods';
import {
  ARCHIVE_COPY,
  ARCHIVED_TAG,
  per100gLine,
  visibleFoods,
} from '@/food/custom-food-form-view-model';
import { type CustomFoodsState, useCustomFoods } from '@/hooks/use-custom-foods';
import { useTheme } from '@/hooks/use-theme';

type Props = {
  onBack: () => void;
};

/** What the screen is showing: the list, the form for a new food, or the form for one food. */
type Mode = { kind: 'list' } | { kind: 'create' } | { kind: 'edit'; food: CustomFood };

export function CustomFoods({ onBack }: Props) {
  const foods = useCustomFoods();
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);

  const closeForm = () => setMode({ kind: 'list' });

  const saveNew = async (input: CustomFoodInput) => {
    const created = await foods.create(input);
    if (created === null) return false;
    closeForm();
    return true;
  };

  const saveEdit = async (id: string, input: CustomFoodInput) => {
    const saved = await foods.update(id, input);
    if (saved) closeForm();
    return saved;
  };

  const archive = async (id: string) => {
    setConfirmArchiveId(null);
    await foods.archive(id);
  };

  const unarchive = async (id: string) => {
    await foods.unarchive(id);
  };

  const shown = visibleFoods(foods.foods, { query, showArchived });

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="subtitle" style={styles.centerText}>
            Custom foods
          </ThemedText>

          <View style={styles.row}>
            <Button label="Back to Food" onPress={onBack} disabled={foods.busy} />
            {mode.kind === 'list' ? (
              <Button label="New food" onPress={() => setMode({ kind: 'create' })} disabled={foods.busy || !foods.ready} />
            ) : null}
          </View>

          {!foods.ready ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}

          {foods.error ? (
            <ThemedText type="smallBold" testID="custom-foods-error">
              {foods.error}
            </ThemedText>
          ) : null}

          {mode.kind === 'create' ? (
            <CustomFoodForm food={null} busy={foods.busy} onSave={saveNew} onCancel={closeForm} />
          ) : mode.kind === 'edit' ? (
            <CustomFoodForm
              food={mode.food}
              busy={foods.busy}
              onSave={(input) => saveEdit(mode.food.id, input)}
              onCancel={closeForm}
            />
          ) : (
            <ListSection
              foods={foods}
              shown={shown}
              query={query}
              onQuery={setQuery}
              showArchived={showArchived}
              onToggleArchived={() => setShowArchived((value) => !value)}
              confirmArchiveId={confirmArchiveId}
              onAskArchive={setConfirmArchiveId}
              onCancelArchive={() => setConfirmArchiveId(null)}
              onArchive={archive}
              onUnarchive={unarchive}
              onEdit={(food) => setMode({ kind: 'edit', food })}
            />
          )}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

type ListProps = {
  foods: CustomFoodsState;
  shown: CustomFood[];
  query: string;
  onQuery: (text: string) => void;
  showArchived: boolean;
  onToggleArchived: () => void;
  confirmArchiveId: string | null;
  onAskArchive: (id: string) => void;
  onCancelArchive: () => void;
  onArchive: (id: string) => void;
  onUnarchive: (id: string) => void;
  onEdit: (food: CustomFood) => void;
};

function ListSection(props: ListProps) {
  const { foods, shown } = props;
  const theme = useTheme();
  const hasAny = foods.foods.length > 0;

  return (
    <View style={styles.section}>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Filter custom foods by name"
          placeholder="Filter by name"
          placeholderTextColor={theme.textSecondary}
          value={props.query}
          onChangeText={props.onQuery}
          style={[styles.input, styles.flex, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
        <Button
          label={props.showArchived ? 'Hide archived' : 'Show archived'}
          onPress={props.onToggleArchived}
          disabled={foods.busy}
        />
      </View>

      {foods.ready && !hasAny && !foods.error ? (
        <ThemedText themeColor="textSecondary">No custom foods yet. Tap New food to add one.</ThemedText>
      ) : null}
      {foods.ready && hasAny && shown.length === 0 ? (
        <ThemedText themeColor="textSecondary">No foods match this filter.</ThemedText>
      ) : null}

      {shown.map((food) => (
        <View key={food.id} style={styles.card} testID={`custom-food-${food.id}`}>
          <View style={styles.row}>
            <ThemedText type="smallBold" style={styles.flex}>
              {food.name}
            </ThemedText>
            {food.archived ? <ThemedText type="small" themeColor="textSecondary">{ARCHIVED_TAG}</ThemedText> : null}
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            {food.barcode ? `Barcode ${food.barcode}` : 'No barcode'}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {per100gLine(food)}
          </ThemedText>

          {props.confirmArchiveId === food.id ? (
            <View style={styles.section}>
              <ThemedText type="small">{ARCHIVE_COPY}</ThemedText>
              <View style={styles.row}>
                <Button label="Archive food" onPress={() => props.onArchive(food.id)} disabled={foods.busy} />
                <Button label="Cancel" onPress={props.onCancelArchive} disabled={foods.busy} />
              </View>
            </View>
          ) : (
            <View style={styles.row}>
              <Button label="Edit" onPress={() => props.onEdit(food)} disabled={foods.busy} />
              {food.archived ? (
                <Button label="Unarchive" onPress={() => props.onUnarchive(food.id)} disabled={foods.busy} />
              ) : (
                <Button label="Archive" onPress={() => props.onAskArchive(food.id)} disabled={foods.busy} />
              )}
            </View>
          )}
        </View>
      ))}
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
