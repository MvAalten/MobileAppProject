import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PinPad } from '@/components/pin-pad';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { AppLock } from '@/lock';
import { formatWait } from '@/lock/format';

type LockScreenProps = {
  appLock: AppLock;
  /** Fingerprint unlock is allowed. */
  biometrics: boolean;
  /** Changes every time the lock screen appears; the fingerprint prompt opens once per value. */
  lockCount: number;
  onUnlocked: () => void;
  /** Wall-clock milliseconds; tests pass a fake clock. */
  now?: () => number;
};

export const FORGOT_PIN_TEXT =
  'Forgot your PIN? It cannot be reset. The only way back in is "Delete all" in Settings, which erases all data (coming in a later version). Until then: Android Settings → Apps → this app → Storage → Clear storage, which also erases all data.';

/** Full-screen and opaque: nothing of the app shows through. */
export function LockScreen({ appLock, biometrics, lockCount, onUnlocked, now = Date.now }: LockScreenProps) {
  const theme = useTheme();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [waitUntil, setWaitUntil] = useState(0);
  const [clock, setClock] = useState(now);
  const prompted = useRef<number | null>(null);

  const remaining = Math.max(0, waitUntil - clock);
  const waiting = remaining > 0;

  // A wait from earlier wrong PINs, also after a restart.
  useEffect(() => {
    let active = true;
    appLock.getRetryAfter().then(
      (ms) => {
        if (active && ms > 0) {
          setWaitUntil(now() + ms);
          setClock(now());
        }
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [appLock, now]);

  // Count down once a second while waiting.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setClock(now()), 1000);
    return () => clearInterval(timer);
  }, [waiting, now]);

  const tryBiometrics = useCallback(async () => {
    setBusy(true);
    try {
      const result = await appLock.unlockWithBiometrics();
      if (result.ok) {
        onUnlocked();
        return;
      }
      if (result.reason === 'lockout') setMessage('Too many fingerprint attempts. Use your PIN.');
      else if (result.reason === 'unavailable') setMessage('Fingerprint is not available. Use your PIN.');
      else if (result.reason === 'error') setMessage('The fingerprint check failed. Use your PIN.');
    } catch {
      setMessage('The fingerprint check failed. Use your PIN.');
    } finally {
      setBusy(false);
    }
  }, [appLock, onUnlocked]);

  // Offer the fingerprint once each time the lock screen appears.
  useEffect(() => {
    if (!biometrics || prompted.current === lockCount) return;
    prompted.current = lockCount;
    void tryBiometrics();
  }, [biometrics, lockCount, tryBiometrics]);

  const submit = async () => {
    const entered = pin;
    setPin('');
    setMessage(null);
    setBusy(true);
    try {
      const result = await appLock.checkPin(entered);
      if (result.ok) {
        setMessage(null);
        onUnlocked();
        return;
      }
      setMessage(result.reason === 'wrong' ? 'Wrong PIN.' : null);
      if (result.retryAfterMs > 0) {
        setWaitUntil(now() + result.retryAfterMs);
        setClock(now());
      }
    } catch {
      setMessage('Could not check the PIN. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ThemedView style={StyleSheet.absoluteFill} testID="lock-screen">
      <SafeAreaView style={styles.safeArea}>
        <ThemedText type="subtitle">Enter PIN</ThemedText>
        <View style={styles.status} accessibilityLiveRegion="polite">
          {message && (
            <ThemedText themeColor="textSecondary" testID="lock-message">
              {message}
            </ThemedText>
          )}
          {waiting && (
            <ThemedText themeColor="textSecondary" testID="lock-wait">
              Try again in {formatWait(remaining)}.
            </ThemedText>
          )}
          {busy && !waiting && <ThemedText themeColor="textSecondary">Checking…</ThemedText>}
        </View>
        <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={busy || waiting} submitLabel="Unlock" />
        {biometrics && (
          <Pressable
            accessibilityRole="button"
            onPress={tryBiometrics}
            disabled={busy}
            style={[styles.link, { backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="small">Use fingerprint</ThemedText>
          </Pressable>
        )}
        <ThemedText type="small" themeColor="textSecondary" style={styles.forgot}>
          {FORGOT_PIN_TEXT}
        </ThemedText>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
  },
  status: {
    minHeight: 48,
    alignItems: 'center',
  },
  link: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 12,
  },
  forgot: {
    textAlign: 'center',
    maxWidth: 360,
  },
});
