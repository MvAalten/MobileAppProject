import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { isDatabaseAvailable } from '@/db';
import { useRangeDelete } from '@/hooks/use-range-delete';
import { useTheme } from '@/hooks/use-theme';
import { RANGE_CONFIRM_PHRASE, phraseMatches, rangeIsEmpty, type RangeKinds } from '@/range-delete/rules';

/**
 * Settings → "Delete by date range". Two dates (YYYY-MM-DD, inclusive), the kinds of data to delete
 * (workouts, food diary entries, or both), a count preview, and a typed confirmation. The delete button
 * stays disabled until a preview exists and the phrase is exact. Rules are in `range-delete/rules.ts`;
 * the reads and the delete are in `range-delete/delete.ts`, run by `hooks/use-range-delete.ts`.
 */
export function DeleteRangeSection() {
  const theme = useTheme();
  const range = useRangeDelete();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kinds, setKinds] = useState<RangeKinds>({ workouts: true, diary: true });
  const [phrase, setPhrase] = useState('');

  if (!isDatabaseAvailable) return null;

  // Any change to the fields makes an old preview stale, so it is cleared and the user previews again.
  const changeFields = (next: { from?: string; to?: string; kinds?: RangeKinds }) => {
    if (next.from !== undefined) setFrom(next.from);
    if (next.to !== undefined) setTo(next.to);
    if (next.kinds !== undefined) setKinds(next.kinds);
    setPhrase('');
    range.clear();
  };

  const preview = () => {
    setPhrase('');
    void range.previewRange(from.trim(), to.trim(), kinds);
  };

  const remove = async () => {
    if (!range.preview) return;
    const done = await range.deletePreviewed(phrase);
    if (done) setPhrase('');
  };

  const canDelete =
    range.preview !== null && !rangeIsEmpty(range.preview.counts) && !range.busy && phraseMatches(phrase);
  const inputStyle = [styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }];

  return (
    <View style={styles.section} testID="delete-range">
      <ThemedText type="subtitle" style={styles.centerText}>
        Delete by date range
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" style={styles.centerText}>
        Deletes finished workouts and food diary entries whose day is in the range, both days included. Open workouts
        are kept. A range can cover at most one year. It cannot be undone.
      </ThemedText>

      <TextInput
        accessibilityLabel="From date"
        placeholder="From (YYYY-MM-DD)"
        placeholderTextColor={theme.textSecondary}
        autoCorrect={false}
        value={from}
        editable={!range.busy}
        onChangeText={(value) => changeFields({ from: value })}
        style={inputStyle}
        testID="delete-range-from"
      />
      <TextInput
        accessibilityLabel="To date"
        placeholder="To (YYYY-MM-DD)"
        placeholderTextColor={theme.textSecondary}
        autoCorrect={false}
        value={to}
        editable={!range.busy}
        onChangeText={(value) => changeFields({ to: value })}
        style={inputStyle}
        testID="delete-range-to"
      />

      <View style={styles.row}>
        <Chip
          label="Workouts"
          selected={kinds.workouts}
          disabled={range.busy}
          onPress={() => changeFields({ kinds: { ...kinds, workouts: !kinds.workouts } })}
        />
        <Chip
          label="Food diary"
          selected={kinds.diary}
          disabled={range.busy}
          onPress={() => changeFields({ kinds: { ...kinds, diary: !kinds.diary } })}
        />
      </View>

      <Button label="Preview" testID="delete-range-preview" onPress={preview} disabled={range.busy} />

      {range.preview ? (
        <View style={styles.section} testID="delete-range-confirm">
          <ThemedText type="small" style={styles.centerText} testID="delete-range-count">
            {range.preview.confirmText}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" style={styles.centerText}>
            {`To confirm, type ${RANGE_CONFIRM_PHRASE} exactly as shown.`}
          </ThemedText>
          <TextInput
            accessibilityLabel="Confirmation phrase"
            placeholder={RANGE_CONFIRM_PHRASE}
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="characters"
            autoCorrect={false}
            value={phrase}
            editable={!range.busy}
            onChangeText={setPhrase}
            style={inputStyle}
            testID="delete-range-phrase"
          />
          <Button
            label="Delete in range"
            testID="delete-range-confirm-button"
            onPress={remove}
            disabled={!canDelete}
          />
        </View>
      ) : null}

      {range.error ? (
        <ThemedText type="smallBold" style={styles.centerText} testID="delete-range-error">
          {range.error}
        </ThemedText>
      ) : null}
      {range.result ? (
        <ThemedText type="small" style={styles.centerText} testID="delete-range-result">
          {range.result}
        </ThemedText>
      ) : null}
    </View>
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
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement }]}
    >
      <ThemedText type="smallBold">{label}</ThemedText>
    </Pressable>
  );
}

function Button({
  label,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? theme.backgroundSelected : theme.backgroundElement },
        disabled && styles.disabled,
      ]}
    >
      <ThemedText type="smallBold">{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: {
    width: '100%',
    gap: Spacing.two,
    alignItems: 'center',
  },
  centerText: {
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
    justifyContent: 'center',
  },
  chip: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.four,
  },
  input: {
    width: '100%',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.two,
  },
  button: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
    borderRadius: Spacing.two,
    alignItems: 'center',
  },
  disabled: {
    opacity: 0.5,
  },
});
