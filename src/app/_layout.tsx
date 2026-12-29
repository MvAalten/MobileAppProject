import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';

import { AppLockGate } from '@/components/app-lock-gate';
import AppTabs from '@/components/app-tabs';
import { useColorScheme } from '@/hooks/use-color-scheme';

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AppLockGate>
        <AppTabs />
      </AppLockGate>
    </ThemeProvider>
  );
}
