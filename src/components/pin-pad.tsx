import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@/lock';

type PinPadProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** Keys do nothing, for example while a PIN is checked or during a wrong-PIN wait. */
  disabled?: boolean;
  submitLabel?: string;
  /** False: the bottom-right key is an empty spot and there is no submit (the wipe confirms elsewhere). */
  showSubmit?: boolean;
};

const ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

/**
 * A number pad for 4–8 digit PINs. Its own keys instead of a TextInput, so no keyboard app
 * sees or learns the PIN. Shows one dot per digit, never the digits.
 */
export function PinPad({
  value,
  onChange,
  onSubmit,
  disabled = false,
  submitLabel = 'OK',
  showSubmit = true,
}: PinPadProps) {
  const theme = useTheme();
  const canSubmit = !disabled && value.length >= PIN_MIN_LENGTH;

  const press = (digit: string) => {
    if (!disabled && value.length < PIN_MAX_LENGTH) onChange(value + digit);
  };

  const key = (label: string, onPress: () => void, accessibilityLabel: string, enabled = !disabled) => (
    <Pressable
      key={accessibilityLabel}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.key,
        { backgroundColor: pressed ? theme.backgroundSelected : theme.backgroundElement },
        !enabled && styles.disabled,
      ]}>
      <ThemedText type="default" style={label.length > 1 ? styles.wordText : styles.keyText}>
        {label}
      </ThemedText>
    </Pressable>
  );

  return (
    <View style={styles.container}>
      <View
        style={styles.dots}
        accessible
        accessibilityLabel={`${value.length} of ${PIN_MAX_LENGTH} digits entered`}
        testID="pin-dots">
        {Array.from({ length: Math.max(PIN_MIN_LENGTH, value.length) }, (_, i) => (
          <View
            key={i}
            style={[styles.dot, { borderColor: theme.text }, i < value.length && { backgroundColor: theme.text }]}
          />
        ))}
      </View>
      {ROWS.map((row) => (
        <View key={row.join('')} style={styles.row}>
          {row.map((digit) => key(digit, () => press(digit), `Digit ${digit}`))}
        </View>
      ))}
      <View style={styles.row}>
        {key('⌫', () => onChange(value.slice(0, -1)), 'Delete digit', !disabled && value.length > 0)}
        {key('0', () => press('0'), 'Digit 0')}
        {showSubmit ? (
          key(submitLabel, onSubmit, submitLabel, canSubmit)
        ) : (
          <View style={styles.key} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: Spacing.two,
  },
  dots: {
    flexDirection: 'row',
    gap: Spacing.three,
    height: 24,
    alignItems: 'center',
    marginBottom: Spacing.three,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.three,
  },
  key: {
    width: 72,
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: {
    fontSize: 22,
  },
  wordText: {
    fontSize: 15,
  },
  disabled: {
    opacity: 0.4,
  },
});
