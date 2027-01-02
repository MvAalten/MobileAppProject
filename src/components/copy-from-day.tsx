/**
 * "Copy from another day", drawn over the Food tab like Meal presets. It chooses a source day (earlier
 * or later, starting at the day before the day shown on Food), lists that day's entries with a checkbox
 * each (all copyable ones checked by default), and appends the checked entries to the day shown on Food.
 * Archived and missing foods are listed disabled with the reason. The copy is append-only and says so.
 * Rules are in `food/copy-from-day-view-model.ts`; reads and the write are in `hooks/use-copy-from-day.ts`.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import {
  canCopy,
  COPY_APPEND_COPY,
  copyButtonText,
  copySummaryText,
  kcalText,
  type CopySourceEntry,
} from '@/food/copy-from-day-view-model';
import { useCopyFromDay } from '@/hooks/use-copy-from-day';
import { useTheme } from '@/hooks/use-theme';

type Props = {
  /** The day shown on the Food tab. Copies always append to this day. */
  toDay: string;
  onBack: () => void;
};

export function CopyFromDay({ toDay, onBack }: Props) {
  const copy = useCopyFromDay(toDay);
  /** The copy result and the source day it was made from: shown only while that day is still the source. */
  const [result, setResult] = useState<{ day: string; text: string } | null>(null);

  const runCopy = async () => {
    setResult(null);
    const from = copy.sourceDay;
    const count = await copy.copy();
    if (count !== null) setResult({ day: from, text: copySummaryText(count, toDay) });
  };

  const copyEnabled = copy.ready && canCopy(copy.sourceDay, toDay, copy.selected.size, copy.busy);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="subtitle" style={styles.centerText}>
            Copy from another day
          </ThemedText>

          <View style={styles.row}>
            <Button label="Back to Food" onPress={onBack} disabled={copy.busy} />
          </View>

          <ThemedText type="small" testID="copy-append-copy">
            {COPY_APPEND_COPY}
          </ThemedText>

          <View style={styles.row}>
            <Button label="Earlier day" onPress={copy.earlierDay} disabled={copy.busy} />
            <ThemedText type="smallBold" testID="copy-source-day" style={styles.flex}>
              {`From ${copy.sourceDay}`}
            </ThemedText>
            <Button label="Later day" onPress={copy.laterDay} disabled={copy.busy} />
          </View>

          {copy.dayProblem ? (
            <ThemedText type="smallBold" testID="copy-day-problem">
              {copy.dayProblem}
            </ThemedText>
          ) : null}

          {!copy.ready && !copy.error ? <ThemedText themeColor="textSecondary">Loading…</ThemedText> : null}

          {copy.ready && copy.entries.length === 0 && !copy.error ? (
            <ThemedText themeColor="textSecondary" testID="copy-empty">
              {`Nothing logged on ${copy.sourceDay}, so there is nothing to copy.`}
            </ThemedText>
          ) : null}

          {copy.ready && copy.entries.length > 0 ? (
            <View style={styles.section}>
              <View style={styles.row}>
                <Button label="Check all" onPress={() => copy.setAll(true)} disabled={copy.busy} />
                <Button label="Clear all" onPress={() => copy.setAll(false)} disabled={copy.busy} />
              </View>
              {copy.entries.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  checked={copy.selected.has(entry.id)}
                  disabled={copy.busy || !entry.copyable}
                  onToggle={() => copy.toggle(entry.id)}
                />
              ))}
            </View>
          ) : null}

          <View style={styles.row}>
            <Button label={copyButtonText(toDay)} onPress={runCopy} disabled={!copyEnabled} />
          </View>

          {copy.error ? (
            <ThemedText type="smallBold" testID="copy-error">
              {copy.error}
            </ThemedText>
          ) : null}

          {result !== null && result.day === copy.sourceDay && copy.error === null ? (
            <ThemedText type="smallBold" testID="copy-result">
              {result.text}
            </ThemedText>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function EntryRow({
  entry,
  checked,
  disabled,
  onToggle,
}: {
  entry: CopySourceEntry;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const name = entry.foodName ?? 'Food no longer available';
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={name}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={[styles.card, styles.entryRow, disabled ? styles.disabled : null]}
      testID={`copy-entry-${entry.id}`}
    >
      <View style={[styles.box, { borderColor: theme.textSecondary }]}>
        {checked ? <ThemedText type="smallBold">✓</ThemedText> : null}
      </View>
      <View style={styles.flex}>
        <ThemedText type="smallBold">{name}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {`${entry.grams} g · ${kcalText(entry.kcal)}`}
        </ThemedText>
        {entry.reason ? (
          <ThemedText type="small" testID={`copy-entry-reason-${entry.id}`}>
            {entry.reason}
          </ThemedText>
        ) : null}
      </View>
    </Pressable>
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
    paddingVertical: Spacing.two,
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  box: {
    width: 24,
    height: 24,
    borderWidth: 1,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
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
  disabled: {
    opacity: 0.5,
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
