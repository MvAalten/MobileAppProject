import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { PinPad } from '@/components/pin-pad';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useAppLock } from '@/hooks/use-app-lock';
import { useTheme } from '@/hooks/use-theme';
import { LOCK_TIMEOUT_MS, type BiometricAvailability, type LockStatus, type PinCheck } from '@/lock';
import { formatWait } from '@/lock/format';

/** Where the user is in a PIN flow. Each PIN typed so far is kept only until the flow ends. */
type Flow =
  | { kind: 'idle' }
  | { kind: 'enable-new' }
  | { kind: 'enable-confirm'; first: string }
  | { kind: 'change-current' }
  | { kind: 'change-new'; current: string }
  | { kind: 'change-confirm'; current: string; first: string }
  | { kind: 'disable' };

const PROMPTS: Record<Exclude<Flow['kind'], 'idle'>, string> = {
  'enable-new': 'Choose a PIN of 4 to 8 digits.',
  'enable-confirm': 'Enter the same PIN again.',
  'change-current': 'Enter your current PIN.',
  'change-new': 'Choose a new PIN of 4 to 8 digits.',
  'change-confirm': 'Enter the new PIN again.',
  disable: 'Enter your PIN to turn off the app lock.',
};

export const NO_RESET_TEXT =
  'A forgotten PIN cannot be reset. "Delete all data" in Settings needs the PIN too, so if it is lost, only clearing the app storage in Android Settings starts over, and it erases all data.';

const TIMEOUT_TEXT = `The app locks when it starts and after ${formatWait(LOCK_TIMEOUT_MS)} in the background.`;

function wrongPinText(check: Exclude<PinCheck, { ok: true }>): string {
  const wait = check.retryAfterMs > 0 ? ` Try again in ${formatWait(check.retryAfterMs)}.` : '';
  return check.reason === 'wrong' ? `Wrong PIN.${wait}` : `Too many wrong PINs.${wait}`;
}

/** The "App lock" section of Settings. */
export function AppLockSettings() {
  const { appLock, supported, settingsChanged } = useAppLock();
  const theme = useTheme();
  const [status, setStatus] = useState<LockStatus | null>(null);
  const [availability, setAvailability] = useState<BiometricAvailability | null>(null);
  const [flow, setFlow] = useState<Flow>({ kind: 'idle' });
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    appLock.getStatus().then(
      (result) => {
        if (active) setStatus(result);
      },
      () => {
        if (active) setMessage('Could not read the app lock settings.');
      },
    );
    return () => {
      active = false;
    };
  }, [appLock, supported]);

  const enabled = status?.enabled === true;

  useEffect(() => {
    if (!supported || !enabled) return;
    let active = true;
    appLock.getBiometricAvailability().then(
      (result) => {
        if (active) setAvailability(result);
      },
      () => {
        if (active) setAvailability('no-hardware');
      },
    );
    return () => {
      active = false;
    };
  }, [appLock, supported, enabled]);

  const update = useCallback(
    (next: LockStatus) => {
      setStatus(next);
      settingsChanged(next);
    },
    [settingsChanged],
  );

  const start = (next: Flow) => {
    setFlow(next);
    setPin('');
    setMessage(null);
  };

  const cancel = () => start({ kind: 'idle' });

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch {
      setMessage('Something went wrong. Nothing was changed.');
      setFlow({ kind: 'idle' });
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const entered = pin;
    setPin('');
    switch (flow.kind) {
      case 'enable-new':
        setMessage(null);
        setFlow({ kind: 'enable-confirm', first: entered });
        return;
      case 'enable-confirm':
        if (entered !== flow.first) {
          setMessage('The PINs did not match. Choose a PIN again.');
          setFlow({ kind: 'enable-new' });
          return;
        }
        void run(async () => {
          await appLock.enable(entered);
          update({ enabled: true, biometrics: false });
          setFlow({ kind: 'idle' });
          setMessage('App lock is on.');
        });
        return;
      case 'change-current':
        void run(async () => {
          const check = await appLock.checkPin(entered);
          if (!check.ok) {
            setMessage(wrongPinText(check));
            return;
          }
          setMessage(null);
          setFlow({ kind: 'change-new', current: entered });
        });
        return;
      case 'change-new':
        setMessage(null);
        setFlow({ kind: 'change-confirm', current: flow.current, first: entered });
        return;
      case 'change-confirm': {
        if (entered !== flow.first) {
          setMessage('The PINs did not match. Choose a new PIN again.');
          setFlow({ kind: 'change-new', current: flow.current });
          return;
        }
        const current = flow.current;
        void run(async () => {
          const check = await appLock.changePin(current, entered);
          setFlow({ kind: 'idle' });
          setMessage(check.ok ? 'PIN changed.' : wrongPinText(check));
        });
        return;
      }
      case 'disable':
        void run(async () => {
          const check = await appLock.disable(entered);
          if (!check.ok) {
            setMessage(wrongPinText(check));
            return;
          }
          update({ enabled: false, biometrics: false });
          setFlow({ kind: 'idle' });
          setMessage('App lock is off.');
        });
        return;
      case 'idle':
        return;
    }
  };

  const toggleBiometrics = (on: boolean) =>
    run(async () => {
      setMessage(null);
      const result = await appLock.setBiometrics(on);
      if (result.ok) {
        update({ enabled: true, biometrics: on });
      } else if (result.reason === 'lockout') {
        setMessage('Too many fingerprint attempts. Try again later.');
      } else if (result.reason === 'unavailable') {
        setMessage('Fingerprint unlock is not available on this device.');
      } else if (result.reason === 'error') {
        setMessage('The fingerprint check failed.');
      }
    });

  if (!supported) {
    return (
      <Section>
        <ThemedText type="small" themeColor="textSecondary" testID="app-lock-status">
          App lock: not available on this device (needs Android 8.0 or newer).
        </ThemedText>
      </Section>
    );
  }

  if (flow.kind !== 'idle') {
    return (
      <Section>
        <ThemedText testID="app-lock-prompt">{PROMPTS[flow.kind]}</ThemedText>
        {flow.kind === 'enable-new' && (
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            {NO_RESET_TEXT}
          </ThemedText>
        )}
        {message && (
          <ThemedText type="small" themeColor="textSecondary" testID="app-lock-message">
            {message}
          </ThemedText>
        )}
        {busy && <ThemedText type="small">Checking…</ThemedText>}
        <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={busy} />
        <Button label="Cancel" onPress={cancel} disabled={busy} />
      </Section>
    );
  }

  return (
    <Section>
      <ThemedText type="small" themeColor="textSecondary" testID="app-lock-status">
        {status === null ? 'App lock: checking…' : enabled ? 'App lock: on' : 'App lock: off'}
      </ThemedText>
      {message && (
        <ThemedText type="small" testID="app-lock-message">
          {message}
        </ThemedText>
      )}
      {status !== null && !enabled && (
        <Button label="Turn on app lock" onPress={() => start({ kind: 'enable-new' })} disabled={busy} />
      )}
      {enabled && (
        <>
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            {TIMEOUT_TEXT}
          </ThemedText>
          <Button label="Change PIN" onPress={() => start({ kind: 'change-current' })} disabled={busy} />
          <Button label="Turn off app lock" onPress={() => start({ kind: 'disable' })} disabled={busy} />
          {availability === 'available' && (
            <View style={[styles.switchRow, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="small">Unlock with fingerprint</ThemedText>
              <Switch
                accessibilityLabel="Unlock with fingerprint"
                value={status?.biometrics === true}
                onValueChange={toggleBiometrics}
                disabled={busy}
              />
            </View>
          )}
          {availability === 'not-enrolled' && (
            <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
              To unlock with a fingerprint, add one in Android Settings first.
            </ThemedText>
          )}
        </>
      )}
    </Section>
  );
}

function Section({ children }: { children: ReactNode }) {
  return (
    <View style={styles.section} testID="app-lock-settings">
      {children}
    </View>
  );
}

function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? theme.backgroundSelected : theme.backgroundElement },
        disabled && styles.disabled,
      ]}>
      <ThemedText type="small">{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: {
    alignItems: 'center',
    gap: Spacing.two,
    width: '100%',
  },
  center: {
    textAlign: 'center',
  },
  button: {
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 12,
    minWidth: 200,
    alignItems: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    borderRadius: 12,
    minWidth: 260,
  },
  disabled: {
    opacity: 0.4,
  },
});
