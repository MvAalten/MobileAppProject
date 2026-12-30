import { fireEvent, render, screen } from '@testing-library/react-native';

import type { ExportDeps } from '@/backup/export';
import { ExportBackupSection } from '@/components/export-backup';

import { FAST_KDF, nodeBackupCrypto } from './helpers/node-backup-crypto';

jest.mock('@/backup/native', () => ({
  isBackupAvailable: true,
  deviceCrypto: {},
  appVersion: () => 'test',
  tempDirectoryPath: jest.fn(),
  listTempFiles: jest.fn(),
  readTempFile: jest.fn(),
  deleteTempFile: jest.fn(),
  pickFolder: jest.fn(),
}));
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true }));

const PASSPHRASE = 'correct horse battery staple';

function deps(overrides: Partial<ExportDeps> = {}): ExportDeps {
  return {
    pickFolder: jest.fn(async () => ({
      name: 'Download',
      writeNewFile: async (name: string) => ({ name, uri: `content://x/${name}` }),
    })),
    snapshot: jest.fn(async () => ({ payload: new Uint8Array(32 + 4096).fill(9), schemaVersion: 0 })),
    crypto: nodeBackupCrypto,
    appVersion: () => '1.0.0',
    now: () => new Date(2026, 11, 28, 9, 0, 0).getTime(),
    kdf: FAST_KDF,
    ...overrides,
  };
}

async function openForm(d: ExportDeps) {
  await render(<ExportBackupSection deps={d} />);
  await fireEvent.press(screen.getByTestId('export-open'));
}

async function type(passphrase: string, confirmation: string) {
  await fireEvent.changeText(screen.getByTestId('export-passphrase'), passphrase);
  await fireEvent.changeText(screen.getByTestId('export-confirmation'), confirmation);
}

function startDisabled(): boolean {
  return screen.getByTestId('export-start').props.accessibilityState?.disabled === true;
}

describe('Export backup section', () => {
  it('opens a form with two hidden passphrase fields', async () => {
    await openForm(deps());
    expect(screen.getByText(/at least 12 characters/)).toBeOnTheScreen();
    for (const id of ['export-passphrase', 'export-confirmation']) {
      const field = screen.getByTestId(id);
      expect(field.props.secureTextEntry).toBe(true);
      expect(field.props.autoCorrect).toBe(false);
    }
  });

  it('shows the strength hint and blocks short or mismatched passphrases', async () => {
    await openForm(deps());
    await type('short', 'short');
    expect(screen.getByTestId('export-strength')).toHaveTextContent('Strength: Too short: use at least 12 characters.');
    expect(screen.getByTestId('export-problem')).toHaveTextContent(/at least 12/);
    expect(startDisabled()).toBe(true);

    await type(PASSPHRASE, `${PASSPHRASE}x`);
    expect(screen.getByTestId('export-strength')).toHaveTextContent('Strength: Strong.');
    expect(screen.getByTestId('export-problem')).toHaveTextContent('The two passphrases do not match.');
    expect(startDisabled()).toBe(true);

    await type(PASSPHRASE, PASSPHRASE);
    expect(screen.queryByTestId('export-problem')).toBeNull();
    expect(startDisabled()).toBe(false);
  });

  it('shows progress, then the saved file, and clears the passphrase', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const d = deps({
      snapshot: jest.fn(async () => {
        await gate;
        return { payload: new Uint8Array(32 + 4096).fill(9), schemaVersion: 0 };
      }),
    });
    await openForm(d);
    await type(PASSPHRASE, PASSPHRASE);
    // Not awaited: the press handler only finishes after the gate opens.
    const pressing = fireEvent.press(screen.getByTestId('export-start'));
    expect(await screen.findByText('Copying the database…')).toBeOnTheScreen();
    expect(screen.getByTestId('export-progress')).toBeOnTheScreen();
    release();
    await pressing;
    expect(await screen.findByTestId('export-saved')).toHaveTextContent(
      /^Backup saved as fitness-backup-20261228-090000\.fbak in Download \(4 KB\)\./,
    );
    await fireEvent.press(screen.getByTestId('export-done'));
    await fireEvent.press(screen.getByTestId('export-open'));
    expect(screen.getByTestId('export-passphrase').props.value).toBe('');
  });

  it('returns to the form with a notice when no folder is chosen', async () => {
    const d = deps({ pickFolder: jest.fn(async () => null) });
    await openForm(d);
    await type(PASSPHRASE, PASSPHRASE);
    await fireEvent.press(screen.getByTestId('export-start'));
    expect(await screen.findByTestId('export-notice')).toHaveTextContent('No folder was chosen, so nothing was saved.');
    expect(d.snapshot).not.toHaveBeenCalled();
    // The passphrase is kept, so the user can try again.
    expect(screen.getByTestId('export-passphrase').props.value).toBe(PASSPHRASE);
  });

  it('shows the error and goes back to the form', async () => {
    const d = deps({ snapshot: jest.fn(async () => Promise.reject(new Error('Could not read fitness.db.'))) });
    await openForm(d);
    await type(PASSPHRASE, PASSPHRASE);
    await fireEvent.press(screen.getByTestId('export-start'));
    expect(await screen.findByTestId('export-failed')).toHaveTextContent('Export failed: Could not read fitness.db.');
    expect(screen.getByTestId('export-failed')).not.toHaveTextContent(PASSPHRASE);
    await fireEvent.press(screen.getByTestId('export-done'));
    expect(screen.getByTestId('export-form')).toBeOnTheScreen();
  });

  it('cancel closes the form and forgets what was typed', async () => {
    await openForm(deps());
    await type(PASSPHRASE, PASSPHRASE);
    await fireEvent.press(screen.getByTestId('export-cancel'));
    await fireEvent.press(screen.getByTestId('export-open'));
    expect(screen.getByTestId('export-passphrase').props.value).toBe('');
  });
});
