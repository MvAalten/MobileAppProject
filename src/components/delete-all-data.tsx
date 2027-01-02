import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { PinPad } from '@/components/pin-pad';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatWait } from '@/lock/format';
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@/lock';
import { isDatabaseAvailable } from '@/db';
import { phraseMatches, WIPE_PHRASE, type Wipe, type WipeResult } from '@/wipe';
import { defaultWipe, WIPE_PLAN } from '@/wipe/device';

type State =
  | { kind: 'closed' }
  | { kind: 'form'; message?: string }
  | { kind: 'deleting' }
  | { kind: 'done' }
  | { kind: 'failed'; message: string };

const WARNING =
  'This deletes all data in the app: every workout, food and meal entry, custom food and preset, and the app\'s own backup copies. It cannot be undone. Backups you exported to a folder you chose are not deleted; remove those yourself. The app lock stays on.';

const STEP_TITLES = { files: 'Data files', key: 'Database key' } as const;

function refusedText(result: Extract<WipeResult, { status: 'refused' }>): string {
  switch (result.reason) {
    case 'phrase':
      return `Type ${WIPE_PHRASE} exactly as shown.`;
    case 'lock-off':
      return 'Turn on the app lock first. Its PIN is what confirms a delete.';
    case 'wrong-pin':
      return 'Wrong PIN. Nothing was deleted.';
    case 'wait':
      return `Too many wrong PINs. Try again in ${formatWait(result.retryAfterMs)}. Nothing was deleted.`;
  }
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
      ]}>
      <ThemedText type="smallBold">{label}</ThemedText>
    </Pressable>
  );
}

function Section({ children }: { children: ReactNode }) {
  return (
    <View style={styles.section} testID="delete-all-data">
      {children}
    </View>
  );
}

/**
 * Settings → "Delete all data": a warning, what is removed, the app PIN and the typed phrase
 * `DELETE`. The confirm button stays disabled until the PIN has 4 to 8 digits and the phrase
 * is exact. `wipe` is for tests; the app uses `defaultWipe`.
 */
export function DeleteAllDataSection({ wipe = defaultWipe }: { wipe?: Wipe }) {
  const theme = useTheme();
  const [state, setState] = useState<State>({ kind: 'closed' });
  const [pin, setPin] = useState('');
  const [phrase, setPhrase] = useState('');

  if (!isDatabaseAvailable) return null;

  const clear = () => {
    setPin('');
    setPhrase('');
  };

  const ready =
    state.kind === 'form' && pin.length >= PIN_MIN_LENGTH && pin.length <= PIN_MAX_LENGTH && phraseMatches(phrase);

  const confirm = async () => {
    if (!ready) return;
    const input = { pin, phrase };
    clear();
    setState({ kind: 'deleting' });
    let result: WipeResult;
    try {
      result = await wipe.wipeAllData(input);
    } catch {
      setState({ kind: 'failed', message: 'The delete could not start. Nothing is confirmed deleted.' });
      return;
    }
    switch (result.status) {
      case 'wiped':
        setState({ kind: 'done' });
        return;
      case 'busy':
        // A delete is already running; its own result is shown when it ends.
        return;
      case 'refused':
        setState({ kind: 'form', message: refusedText(result) });
        return;
      case 'failed':
        setState({ kind: 'failed', message: result.message });
        return;
    }
  };

  if (state.kind === 'closed') {
    return (
      <Button label="Delete all data" testID="delete-all-open" onPress={() => setState({ kind: 'form' })} />
    );
  }

  if (state.kind === 'deleting') {
    return (
      <Section>
        <ThemedText type="small" themeColor="textSecondary" testID="delete-all-progress">
          Deleting…
        </ThemedText>
      </Section>
    );
  }

  if (state.kind === 'done') {
    return (
      <Section>
        <ThemedText type="small" style={styles.center} testID="delete-all-done">
          All data was deleted. Close the app completely and open it again to start with an empty database.
        </ThemedText>
      </Section>
    );
  }

  if (state.kind === 'failed') {
    return (
      <Section>
        <ThemedText type="small" style={styles.center} testID="delete-all-failed">
          {state.message}
        </ThemedText>
        <Button label="Back" testID="delete-all-back" onPress={() => setState({ kind: 'form' })} />
      </Section>
    );
  }

  const inputStyle = [styles.input, { color: theme.text, borderColor: theme.backgroundSelected }];
  return (
    <Section>
      <ThemedText type="smallBold" style={styles.center}>
        Delete all data
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" style={styles.center} testID="delete-all-warning">
        {WARNING}
      </ThemedText>
      <View style={styles.list} testID="delete-all-plan">
        {WIPE_PLAN.map((step) => (
          <View key={step.id} style={styles.listStep}>
            <ThemedText type="smallBold">
              {STEP_TITLES[step.id]}
            </ThemedText>
            {step.targets.map((target) => (
              <ThemedText key={target} type="small" themeColor="textSecondary">
                {`• ${target}`}
              </ThemedText>
            ))}
          </View>
        ))}
      </View>
      {state.message ? (
        <ThemedText type="small" style={styles.center} testID="delete-all-message">
          {state.message}
        </ThemedText>
      ) : null}
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        Enter your app PIN ({PIN_MIN_LENGTH} to {PIN_MAX_LENGTH} digits).
      </ThemedText>
      <PinPad value={pin} onChange={setPin} onSubmit={() => {}} showSubmit={false} />
      <TextInput
        style={inputStyle}
        value={phrase}
        onChangeText={setPhrase}
        placeholder={`Type ${WIPE_PHRASE}`}
        placeholderTextColor={theme.textSecondary}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        accessibilityLabel={`Type ${WIPE_PHRASE} to confirm`}
        testID="delete-all-phrase"
      />
      <View style={styles.row}>
        <Button
          label="Cancel"
          testID="delete-all-cancel"
          onPress={() => {
            clear();
            setState({ kind: 'closed' });
          }}
        />
        <Button label="Delete all data" testID="delete-all-confirm" disabled={!ready} onPress={confirm} />
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  section: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: Spacing.two,
  },
  center: {
    textAlign: 'center',
  },
  list: {
    alignSelf: 'stretch',
    gap: Spacing.two,
  },
  listStep: {
    gap: Spacing.one,
  },
  input: {
    alignSelf: 'stretch',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 16,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  button: {
    borderRadius: 8,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  disabled: {
    opacity: 0.4,
  },
});
