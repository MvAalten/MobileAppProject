import { PlaceholderScreen } from '@/components/placeholder-screen';
import { ThemedText } from '@/components/themed-text';
import { formatStorageStatus } from '@/db';
import { useStorageStatus } from '@/hooks/use-storage-status';

export default function SettingsScreen() {
  const status = useStorageStatus();
  return (
    <PlaceholderScreen
      title="Settings"
      description="Start screen, units, app lock and encrypted backups — coming soon.">
      <ThemedText type="small" themeColor="textSecondary" testID="storage-status">
        {formatStorageStatus(status)}
      </ThemedText>
    </PlaceholderScreen>
  );
}
