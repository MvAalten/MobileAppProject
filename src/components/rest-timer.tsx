/**
 * The rest timer on the workout screen: a countdown with "+15 s" and "Skip", then "Rest over".
 * It starts when `startSignal` changes (the parent adds 1 after each completed working set). It
 * vibrates once when a rest runs out, through the platform layer only. No sound, no notification.
 */
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { vibration } from '@/platform';
import { useRestTimer } from '@/hooks/use-rest-timer';

export type RestTimerProps = {
  /** Start a rest each time this number changes. The first value seen does not start one. */
  startSignal: number;
  /** Injected clock (ms since epoch). Defaults to `Date.now`. */
  now?: () => number;
  /** Replaces the default one-pulse vibration (tests, or a caller with its own feedback). */
  onFinished?: () => void;
};

/** One pulse. A device that cannot vibrate (web) is not an error for the timer, so it is ignored. */
function vibrateOnce(): void {
  vibration.vibrate().catch(() => undefined);
}

export function RestTimer({ startSignal, now, onFinished = vibrateOnce }: RestTimerProps) {
  const timer = useRestTimer({ now, onFinished });
  const { view, start, skip, extend } = timer;

  const seenSignal = useRef(startSignal);
  useEffect(() => {
    if (startSignal !== seenSignal.current) {
      seenSignal.current = startSignal;
      start();
    }
  }, [startSignal, start]);

  if (view.phase === 'idle') return null;

  return (
    <View style={styles.row} accessibilityLiveRegion="polite">
      <ThemedText type="subtitle" testID="rest-timer-text">
        {view.text}
      </ThemedText>
      {view.phase === 'running' ? (
        <View style={styles.buttons}>
          <Pressable
            accessibilityRole="button"
            disabled={!view.canExtend}
            onPress={extend}
            style={styles.button}
          >
            <ThemedText type="smallBold">+15 s</ThemedText>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={skip} style={styles.button}>
            <ThemedText type="smallBold">Skip</ThemedText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  buttons: {
    flexDirection: 'row',
    gap: 16,
  },
  button: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
});
