import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import {
  exportBackup,
  isBackupAvailable,
  MIN_PASSPHRASE_LENGTH,
  passphraseProblem,
  passphraseStrength,
  strengthHint,
  type ExportDeps,
  type ExportStage,
} from '@/backup';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const STAGE_TEXT: Record<ExportStage, string> = {
  'choosing-folder': 'Choose a folder for the backup…',
  copying: 'Copying the database…',
  'deriving-key': 'Deriving the key from your passphrase (this takes a few seconds)…',
  encrypting: 'Encrypting…',
  saving: 'Saving the file…',
};

type State =
  | { step: 'closed' }
  | { step: 'form'; notice?: string }
  | { step: 'running'; stage: ExportStage }
  | { step: 'saved'; text: string }
  | { step: 'failed'; message: string };

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

/**
 * Settings → "Export backup": two passphrase fields with a strength hint, then the system
 * folder picker, progress, and the result. `deps` is for tests.
 */
export function ExportBackupSection({ deps }: { deps?: ExportDeps }) {
  const theme = useTheme();
  const [state, setState] = useState<State>({ step: 'closed' });
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');

  if (!isBackupAvailable) {
    return (
      <ThemedText type="small" themeColor="textSecondary" testID="export-unavailable">
        Backups are not available on web.
      </ThemedText>
    );
  }

  const clear = () => {
    setPassphrase('');
    setConfirmation('');
  };

  const start = async () => {
    setState({ step: 'running', stage: 'choosing-folder' });
    try {
      const result = await exportBackup(
        passphrase,
        confirmation,
        (stage) => setState({ step: 'running', stage }),
        deps,
      );
      if (result.status === 'cancelled') {
        setState({ step: 'form', notice: 'No folder was chosen, so nothing was saved.' });
        return;
      }
      clear();
      setState({
        step: 'saved',
        text: `Backup saved as ${result.fileName} in ${result.folderName} (${formatSize(result.bytes)}). Keep the passphrase safe: without it the backup cannot be restored.`,
      });
    } catch (error) {
      setState({ step: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  };

  if (state.step === 'closed') {
    return (
      <Button
        label="Export backup"
        testID="export-open"
        onPress={() => setState({ step: 'form' })}
      />
    );
  }

  if (state.step === 'running') {
    return (
      <View style={styles.section} testID="export-progress">
        <ActivityIndicator color={theme.text} />
        <ThemedText type="small" style={styles.center}>
          {STAGE_TEXT[state.stage]}
        </ThemedText>
      </View>
    );
  }

  if (state.step === 'saved' || state.step === 'failed') {
    const saved = state.step === 'saved';
    return (
      <View style={styles.section}>
        <ThemedText type="small" style={styles.center} testID={saved ? 'export-saved' : 'export-failed'}>
          {saved ? state.text : `Export failed: ${state.message}`}
        </ThemedText>
        <Button
          label={saved ? 'Done' : 'Back'}
          testID="export-done"
          onPress={() => setState(saved ? { step: 'closed' } : { step: 'form' })}
        />
      </View>
    );
  }

  const problem = passphraseProblem(passphrase, confirmation);
  const strength = passphraseStrength(passphrase);
  const inputStyle = [styles.input, { color: theme.text, borderColor: theme.backgroundSelected }];
  return (
    <View style={styles.section} testID="export-form">
      <ThemedText type="smallBold">Export backup</ThemedText>
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        The backup is encrypted with this passphrase, not with this phone&apos;s key, so you can
        restore it on another phone. If you forget it, the backup cannot be opened. Use at least{' '}
        {MIN_PASSPHRASE_LENGTH} characters; four or more random words work well.
      </ThemedText>
      <TextInput
        style={inputStyle}
        value={passphrase}
        onChangeText={setPassphrase}
        placeholder="Passphrase"
        placeholderTextColor={theme.textSecondary}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        accessibilityLabel="Passphrase"
        testID="export-passphrase"
      />
      <TextInput
        style={inputStyle}
        value={confirmation}
        onChangeText={setConfirmation}
        placeholder="Repeat passphrase"
        placeholderTextColor={theme.textSecondary}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        accessibilityLabel="Repeat passphrase"
        testID="export-confirmation"
      />
      {passphrase.length > 0 ? (
        <ThemedText
          type="small"
          themeColor={strength === 'strong' ? 'text' : 'textSecondary'}
          testID="export-strength">
          Strength: {strengthHint(passphrase)}
        </ThemedText>
      ) : null}
      {passphrase.length > 0 && confirmation.length > 0 && problem ? (
        <ThemedText type="small" themeColor="textSecondary" testID="export-problem">
          {problem}
        </ThemedText>
      ) : null}
      {state.notice ? (
        <ThemedText type="small" themeColor="textSecondary" testID="export-notice">
          {state.notice}
        </ThemedText>
      ) : null}
      <View style={styles.row}>
        <Button
          label="Cancel"
          testID="export-cancel"
          onPress={() => {
            clear();
            setState({ step: 'closed' });
          }}
        />
        <Button
          label="Choose folder and export"
          testID="export-start"
          disabled={problem !== null}
          onPress={start}
        />
      </View>
    </View>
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
