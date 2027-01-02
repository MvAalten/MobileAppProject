import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { DeleteAllDataSection } from '@/components/delete-all-data';
import { forgetDatabaseForTests, markDatabaseWiped, waitForPendingOpen } from '@/db/connection';
import { createWipe, type WipeDeps } from '@/wipe';

// The section's own rules are in wipe-rules.test.ts. Here: the screen gates the confirm button.
// `@/db` is the real module (its connection, with the wiped flag); only the device is replaced.
jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
  databaseFileExists: jest.fn(),
  deleteSecret: jest.fn(async () => undefined),
  removeDatabaseFiles: jest.fn(),
}));
jest.mock('@/wipe/device', () => ({
  defaultWipe: { wipeAllData: jest.fn() },
  WIPE_PLAN: [
    { id: 'files', targets: ['fitness.db'] },
    { id: 'key', targets: ['sqlcipher_key_v1'] },
  ],
}));

function wipeWith(overrides: Partial<WipeDeps> = {}) {
  const deps: WipeDeps = {
    lockEnabled: async () => true,
    checkPin: jest.fn(async () => ({ ok: true as const })),
    awaitPendingOpen: waitForPendingOpen,
    removeFiles: jest.fn(async () => {}),
    removeKey: jest.fn(async () => {}),
    markWiped: markDatabaseWiped,
    ...overrides,
  };
  return { wipe: createWipe(deps), deps };
}

beforeEach(() => {
  forgetDatabaseForTests();
});

async function openForm() {
  await fireEvent.press(screen.getByTestId('delete-all-open'));
  await waitFor(() => expect(screen.getByLabelText('Digit 1')).toBeOnTheScreen());
}

async function pressDigits(digits: string) {
  for (const digit of digits) await fireEvent.press(screen.getByLabelText(`Digit ${digit}`));
}

describe('Delete all data screen', () => {
  it('keeps confirm disabled until the PIN has 4 digits and the phrase is DELETE', async () => {
    const { wipe } = wipeWith();
    await render(<DeleteAllDataSection wipe={wipe} />);
    await openForm();

    const confirm = () => screen.getByTestId('delete-all-confirm');
    expect(confirm()).toBeDisabled();

    await pressDigits('123');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    expect(confirm()).toBeDisabled();

    await pressDigits('4');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'delete');
    expect(confirm()).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    expect(confirm()).toBeEnabled();
  });

  it('shows the done message after a successful wipe, and the warning before it', async () => {
    const { wipe, deps } = wipeWith();
    await render(<DeleteAllDataSection wipe={wipe} />);
    await openForm();
    expect(screen.getByTestId('delete-all-warning')).toHaveTextContent(/cannot be undone/);

    await pressDigits('1234');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    await fireEvent.press(screen.getByTestId('delete-all-confirm'));

    await waitFor(() => expect(screen.getByTestId('delete-all-done')).toBeOnTheScreen());
    expect(screen.getByTestId('delete-all-done')).toHaveTextContent('All data was deleted. Close and reopen the app.');
    expect(deps.removeFiles).toHaveBeenCalledTimes(1);
    expect(deps.removeKey).toHaveBeenCalledTimes(1);
  });

  it('shows the failed step and does not claim success when the file step fails', async () => {
    const { wipe, deps } = wipeWith({
      removeFiles: jest.fn(async () => {
        throw new Error('boom');
      }),
    });
    await render(<DeleteAllDataSection wipe={wipe} />);
    await openForm();
    await pressDigits('1234');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    await fireEvent.press(screen.getByTestId('delete-all-confirm'));

    await waitFor(() => expect(screen.getByTestId('delete-all-failed')).toHaveTextContent(/The wipe did not finish/));
    expect(screen.getByTestId('delete-all-failed')).toHaveTextContent(/Close and reopen the app, then try again/);
    expect(screen.queryByTestId('delete-all-done')).toBeNull();
    // The database is blocked now, so there is no way back to the form before a restart.
    expect(screen.queryByTestId('delete-all-back')).toBeNull();
    expect(deps.removeKey).not.toHaveBeenCalled();
  });

  it('shows the key-step message when only the key is left', async () => {
    const { wipe } = wipeWith({
      removeKey: jest.fn(async () => {
        throw new Error('keystore busy');
      }),
    });
    await render(<DeleteAllDataSection wipe={wipe} />);
    await openForm();
    await pressDigits('1234');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    await fireEvent.press(screen.getByTestId('delete-all-confirm'));

    await waitFor(() => expect(screen.getByTestId('delete-all-failed')).toBeOnTheScreen());
    expect(screen.getByTestId('delete-all-failed')).toHaveTextContent(
      'The data files were deleted. Only the database key is left. Close and reopen the app, then try again to remove it.',
    );
  });

  it('after a wipe in this run (real wiped state), a fresh mount shows the restart message and no actions', async () => {
    // The real flag, set the way the wipe sets it. Then a fresh mount, as on a later visit.
    markDatabaseWiped();
    const { wipe } = wipeWith();
    await render(<DeleteAllDataSection wipe={wipe} />);
    expect(screen.getByTestId('delete-all-restart')).toHaveTextContent(/Close the app completely and open it again/);
    expect(screen.queryByTestId('delete-all-open')).toBeNull();
    expect(screen.queryByTestId('delete-all-confirm')).toBeNull();
  });

  it('after a wipe in this run, shows only the done message (no open, no form)', async () => {
    const { wipe } = wipeWith();
    await render(<DeleteAllDataSection wipe={wipe} />);
    await openForm();
    await pressDigits('1234');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    await fireEvent.press(screen.getByTestId('delete-all-confirm'));
    await waitFor(() => expect(screen.getByTestId('delete-all-done')).toBeOnTheScreen());
    expect(screen.queryByTestId('delete-all-open')).toBeNull();
    expect(screen.queryByTestId('delete-all-confirm')).toBeNull();
  });

  it('shows a wrong PIN and keeps the form open', async () => {
    const { wipe } = wipeWith({
      checkPin: async () => ({ ok: false, reason: 'wrong', retryAfterMs: 0 }),
    });
    await render(<DeleteAllDataSection wipe={wipe} />);
    await openForm();
    await pressDigits('9999');
    await fireEvent.changeText(screen.getByTestId('delete-all-phrase'), 'DELETE');
    await fireEvent.press(screen.getByTestId('delete-all-confirm'));

    await waitFor(() => expect(screen.getByTestId('delete-all-message')).toHaveTextContent(/Wrong PIN/));
    expect(screen.getByTestId('delete-all-confirm')).toBeDisabled();
  });
});
