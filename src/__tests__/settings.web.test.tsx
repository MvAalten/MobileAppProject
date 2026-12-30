import { render, screen } from '@testing-library/react-native';

import SettingsScreen from '@/app/settings';

// The real web variant of the native wrapper: no op-sqlite, isDatabaseAvailable is false.
jest.mock('@/db/native', () => jest.requireActual('@/db/native.web'));
// The same for the backup export: isBackupAvailable is false.
jest.mock('@/backup/native', () => jest.requireActual('@/backup/native.web'));

describe('Settings screen (web)', () => {
  it('shows "Storage: not available on web" and never an error', async () => {
    await render(<SettingsScreen />);
    expect(await screen.findByText('Storage: not available on web')).toBeOnTheScreen();
    expect(screen.getByTestId('storage-status')).toHaveTextContent('Storage: not available on web');
    expect(screen.queryByText(/Storage: error/)).toBeNull();
  });

  it('says that backups are not available on web', async () => {
    await render(<SettingsScreen />);
    expect(await screen.findByTestId('export-unavailable')).toHaveTextContent('Backups are not available on web.');
    expect(screen.queryByText('Export backup')).toBeNull();
  });
});
