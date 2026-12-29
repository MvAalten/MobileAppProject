import { useCallback, useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';

import { LockScreen } from '@/components/lock-screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { AppLockContext, type AppLockContextValue } from '@/hooks/use-app-lock';
import { useTheme } from '@/hooks/use-theme';
import {
  defaultAppLock,
  initialLockState,
  isAppLockSupported,
  lockReducer,
  type AppLock,
  type LockStatus,
} from '@/lock';

type AppLockGateProps = {
  children: ReactNode;
  appLock?: AppLock;
  supported?: boolean;
  /** Wall-clock milliseconds; tests pass a fake clock. */
  now?: () => number;
};

/**
 * Draws the lock screen over the app when the lock is on: on a cold start, and after
 * `LOCK_TIMEOUT_MS` in the background. Until the first unlock of a run the app's screens are
 * not mounted at all; after that they stay mounted under the opaque lock screen, but hidden
 * from accessibility services and touches. See `src/lock/lock-state.ts`.
 */
export function AppLockGate({
  children,
  appLock = defaultAppLock,
  supported = isAppLockSupported,
  now = Date.now,
}: AppLockGateProps) {
  const [state, dispatch] = useReducer(lockReducer, initialLockState);
  const theme = useTheme();

  useEffect(() => {
    if (state.phase !== 'loading') return;
    if (!supported) {
      dispatch({ type: 'loaded', enabled: false, biometrics: false });
      return;
    }
    let active = true;
    appLock.getStatus().then(
      (status) => {
        if (active) dispatch({ type: 'loaded', ...status });
      },
      () => {
        if (active) dispatch({ type: 'load-failed' });
      },
    );
    return () => {
      active = false;
    };
  }, [state.phase, supported, appLock]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') dispatch({ type: 'background', at: now() });
      else if (next === 'active') dispatch({ type: 'foreground', at: now() });
    });
    return () => subscription.remove();
  }, [now]);

  const settingsChanged = useCallback(
    (status: LockStatus) => dispatch({ type: 'settings-changed', ...status }),
    [],
  );
  const onUnlocked = useCallback(() => dispatch({ type: 'unlocked' }), []);

  const context = useMemo<AppLockContextValue>(
    () => ({ appLock, supported, settingsChanged }),
    [appLock, supported, settingsChanged],
  );

  const hidden = state.phase !== 'unlocked';

  return (
    <AppLockContext.Provider value={context}>
      <View style={[styles.root, { backgroundColor: theme.background }]}>
        {state.contentReady && (
          <View
            style={styles.root}
            testID="app-content"
            importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
            accessibilityElementsHidden={hidden}
            pointerEvents={hidden ? 'none' : 'auto'}>
            {children}
          </View>
        )}
        {state.phase === 'locked' && (
          <LockScreen
            appLock={appLock}
            biometrics={state.biometrics}
            lockCount={state.lockCount}
            onUnlocked={onUnlocked}
            now={now}
          />
        )}
        {state.phase === 'loading' && <ThemedView style={StyleSheet.absoluteFill} testID="lock-loading" />}
        {state.phase === 'error' && (
          <ThemedView style={[StyleSheet.absoluteFill, styles.center]} testID="lock-error">
            <ThemedText style={styles.text}>Could not read the app lock settings.</ThemedText>
            <Pressable
              accessibilityRole="button"
              onPress={() => dispatch({ type: 'retry' })}
              style={[styles.button, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText>Try again</ThemedText>
            </Pressable>
          </ThemedView>
        )}
      </View>
    </AppLockContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
  },
  text: {
    textAlign: 'center',
  },
  button: {
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 12,
  },
});
