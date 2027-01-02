/**
 * The Meal presets screen, drawn over the Food tab like Custom foods. It lists the active presets (the
 * data layer's order, with a name filter), logs a preset to the day shown on the Food tab (append-only,
 * the copy says so), opens the create form, and archives a preset after a confirm step. Archived presets
 * show only on request. Rules are in `food/meal-preset-form-view-model.ts`; reads and writes are in
 * `hooks/use-meal-presets.ts`.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MealPresetForm } from '@/components/meal-preset-form';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import {
  ARCHIVE_PRESET_COPY,
  ARCHIVED_PRESET_TAG,
  itemCountText,
  LOG_APPEND_COPY,
  logSummaryText,
  visiblePresets,
} from '@/food/meal-preset-form-view-model';
import type { MealPresetItemInput } from '@/food/presets';
import { useMealPresets, type MealPresetsState } from '@/hooks/use-meal-presets';
import { useTheme } from '@/hooks/use-theme';

type Props = {
  /** The day shown on the Food tab. Logging always writes to this day. */
  day: string;
  onBack: () => void;
};

type Mode = { kind: 'list' } | { kind: 'create' };

/** The last successful log, shown under the list. Set only when entries were written. */
type LastLogged = { presetName: string; count: number; day: string };

export function MealPresets({ day, onBack }: Props) {
  const presets = useMealPresets();
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);
  const [lastLogged, setLastLogged] = useState<LastLogged | null>(null);

  const saveNew = async (name: string, items: MealPresetItemInput[]) => {
    const created = await presets.create(name, items);
    if (created === null) return false;
    setMode({ kind: 'list' });
    return true;
  };

  const archive = async (id: string) => {
    setConfirmArchiveId(null);
    await presets.archive(id);
  };

  /** Shows the count the data layer wrote. A null result (refused, busy or failed) shows nothing here. */
  const log = async (id: string, name: string) => {
    const written = await presets.logToDay(id, day);
    if (written === null) return;
    setLastLogged({ presetName: name, count: written, day });
  };

  const shown = visiblePresets(presets.presets, { query, showArchived });

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="subtitle" style={styles.centerText}>
            Meal presets
          </ThemedText>

          <View style={styles.row}>
            <Button label="Back to Food" onPress={onBack} disabled={presets.busy} />
            {mode.kind === 'list' ? (
              <Button
                label="New preset"
                onPress={() => setMode({ kind: 'create' })}
                disabled={presets.busy || !presets.ready}
              />
            ) : null}
          </View>

          {!presets.ready ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}

          {presets.error ? (
            <ThemedText type="smallBold" testID="meal-presets-error">
              {presets.error}
            </ThemedText>
          ) : null}

          {mode.kind === 'create' ? (
            <MealPresetForm
              foods={presets.foods}
              busy={presets.busy}
              onSave={saveNew}
              onCancel={() => setMode({ kind: 'list' })}
            />
          ) : (
            <ListSection
              state={presets}
              shown={shown}
              day={day}
              query={query}
              onQuery={setQuery}
              showArchived={showArchived}
              onToggleArchived={() => setShowArchived((value) => !value)}
              lastLogged={lastLogged}
              confirmArchiveId={confirmArchiveId}
              onAskArchive={setConfirmArchiveId}
              onCancelArchive={() => setConfirmArchiveId(null)}
              onArchive={archive}
              onUnarchive={(id) => void presets.unarchive(id)}
              onLog={log}
            />
          )}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

type ListProps = {
  state: MealPresetsState;
  shown: MealPresetsState['presets'];
  day: string;
  query: string;
  onQuery: (text: string) => void;
  showArchived: boolean;
  onToggleArchived: () => void;
  lastLogged: LastLogged | null;
  confirmArchiveId: string | null;
  onAskArchive: (id: string) => void;
  onCancelArchive: () => void;
  onArchive: (id: string) => void;
  onUnarchive: (id: string) => void;
  onLog: (id: string, name: string) => void;
};

function ListSection(props: ListProps) {
  const { state, shown, day } = props;
  const theme = useTheme();
  const hasAny = state.presets.some((preset) => !preset.archived);

  return (
    <View style={styles.section}>
      <ThemedText type="small" themeColor="textSecondary">
        {`Day shown on Food: ${day}`}
      </ThemedText>
      <ThemedText type="small" testID="log-copy">
        {LOG_APPEND_COPY}
      </ThemedText>

      {props.lastLogged ? (
        <ThemedText type="smallBold" testID="log-result">
          {`${props.lastLogged.presetName}: ${logSummaryText(props.lastLogged.count, props.lastLogged.day)}`}
        </ThemedText>
      ) : null}

      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Filter meal presets by name"
          placeholder="Filter by name"
          placeholderTextColor={theme.textSecondary}
          value={props.query}
          onChangeText={props.onQuery}
          style={[styles.input, styles.flex, { color: theme.text, backgroundColor: theme.backgroundElement }]}
        />
        <Button
          label={props.showArchived ? 'Hide archived' : 'Show archived'}
          onPress={props.onToggleArchived}
          disabled={state.busy}
        />
      </View>

      {state.ready && !hasAny && !state.error ? (
        <ThemedText themeColor="textSecondary">No meal presets yet. Tap New preset to make one.</ThemedText>
      ) : null}
      {state.ready && hasAny && shown.length === 0 ? (
        <ThemedText themeColor="textSecondary">No presets match this filter.</ThemedText>
      ) : null}

      {shown.map((preset) => (
        <View key={preset.id} style={styles.card} testID={`meal-preset-${preset.id}`}>
          <View style={styles.row}>
            <ThemedText type="smallBold" style={styles.flex}>
              {preset.name}
            </ThemedText>
            {preset.archived ? (
              <ThemedText type="small" themeColor="textSecondary">
                {ARCHIVED_PRESET_TAG}
              </ThemedText>
            ) : null}
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            {itemCountText(preset.itemCount)}
          </ThemedText>

          {props.confirmArchiveId === preset.id ? (
            <View style={styles.section}>
              <ThemedText type="small">{ARCHIVE_PRESET_COPY}</ThemedText>
              <View style={styles.row}>
                <Button label="Archive preset" onPress={() => props.onArchive(preset.id)} disabled={state.busy} />
                <Button label="Cancel" onPress={props.onCancelArchive} disabled={state.busy} />
              </View>
            </View>
          ) : preset.archived ? (
            <View style={styles.row}>
              <Button label="Unarchive" onPress={() => props.onUnarchive(preset.id)} disabled={state.busy} />
            </View>
          ) : (
            <View style={styles.row}>
              <Button
                label={`Log to ${day}`}
                onPress={() => props.onLog(preset.id, preset.name)}
                disabled={state.busy}
              />
              <Button label="Archive" onPress={() => props.onAskArchive(preset.id)} disabled={state.busy} />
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
