import { render, screen } from '@testing-library/react-native';

import SettingsScreen from '@/app/settings';
import { openNativeConnection } from '@/db/native';

// The real db layer runs on top of a fake native connection.
jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
}));

const mockOpen = openNativeConnection as jest.Mock;

function connection(failRead: boolean) {
  return {
    execute: jest.fn(async (sql: string) => {
      if (sql === 'PRAGMA cipher_version') return { rows: [{ cipher_version: '4.21.0 community' }] };
      if (sql.startsWith('SELECT') && failRead) throw new Error('file is not a database');
      if (sql.startsWith('PRAGMA journal_mode')) return { rows: [{ journal_mode: 'wal' }] };
      return { rows: [{}] };
    }),
    close: jest.fn(),
  };
}

describe('Settings screen (native)', () => {
  beforeEach(() => mockOpen.mockReset());

  it('renders the Settings title and the storage line', async () => {
    mockOpen.mockReturnValue(connection(false));
    await render(<SettingsScreen />);
    expect(screen.getByText('Settings')).toBeOnTheScreen();
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
  });

  it('shows "Storage: checking…" until the check finishes', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const conn = connection(false);
    const inner = conn.execute.getMockImplementation()!;
    conn.execute.mockImplementation(async (sql: string) => {
      if (sql === 'PRAGMA cipher_version') await gate;
      return inner(sql);
    });
    mockOpen.mockReturnValue(conn);
    await render(<SettingsScreen />);
    expect(screen.getByTestId('storage-status')).toHaveTextContent('Storage: checking…');
    release();
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
  });

  it('shows the encrypted status with the SQLCipher version', async () => {
    const conn = connection(false);
    mockOpen.mockReturnValue(conn);
    await render(<SettingsScreen />);
    expect(await screen.findByText('Storage: encrypted (SQLCipher 4.21.0 community)')).toBeOnTheScreen();
    expect(screen.getByTestId('storage-status')).toHaveTextContent(
      'Storage: encrypted (SQLCipher 4.21.0 community)',
    );
    expect(conn.close).toHaveBeenCalledTimes(1);
  });

  it('shows the error status with a neutral message and no key', async () => {
    mockOpen.mockReturnValue(connection(true));
    await render(<SettingsScreen />);
    const text =
      'Storage: error - Could not read fitness.db (wrong key, not encrypted, or locked).';
    expect(await screen.findByText(text)).toBeOnTheScreen();
    expect(screen.getByTestId('storage-status')).toHaveTextContent(text);
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/x'|[0-9a-f]{64}/);
  });

  it('shows an error when the native open throws', async () => {
    mockOpen.mockImplementation(() => {
      throw new Error('native boom');
    });
    await render(<SettingsScreen />);
    expect(await screen.findByText('Storage: error - Could not open fitness.db.')).toBeOnTheScreen();
  });
});
