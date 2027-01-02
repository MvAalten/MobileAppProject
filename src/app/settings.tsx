import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppLockSettings } from '@/components/app-lock-settings';
import { DeleteAllDataSection } from '@/components/delete-all-data';
import { DeleteRangeSection } from '@/components/delete-range';
import { ExportBackupSection } from '@/components/export-backup';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { formatStorageStatus } from '@/db';
import { useStorageStatus } from '@/hooks/use-storage-status';

export default function SettingsScreen() {
  const status = useStorageStatus();
  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="subtitle" style={styles.centerText}>
            Settings
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.centerText}>
            Start screen, units and encrypted backups — coming soon.
          </ThemedText>
          <AppLockSettings />
          <ExportBackupSection />
          <DeleteRangeSection />
          <DeleteAllDataSection />
          <ThemedText type="small" themeColor="textSecondary" testID="storage-status">
            {formatStorageStatus(status)}
          </ThemedText>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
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
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.three,
  },
  centerText: {
    textAlign: 'center',
  },
});
