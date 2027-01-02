import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { DeleteAllDataSection } from '@/components/delete-all-data';
import { createWipe, type WipeDeps } from '@/wipe';

// The section's own rules are in wipe-rules.test.ts. Here: the screen gates the confirm button.
jest.mock('@/db', () => ({ isDatabaseAvailable: true, isDatabaseWiped: () => false }));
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
    removeFiles: jest.fn(async () => {}),
    removeKey: jest.fn(async () => {}),
    markWiped: jest.fn(),
    ...overrides,
  };
  return { wipe: createWipe(deps), deps };
}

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

    await waitFor(() => expect(screen.getByTestId('delete-all-failed')).toHaveTextContent(/Nothing is confirmed deleted/));
    expect(screen.queryByTestId('delete-all-done')).toBeNull();
    expect(deps.removeKey).not.toHaveBeenCalled();
  });

  it('with the app lock off: no PIN pad, no confirm, only the turn-on-the-lock message', async () => {
    const { wipe, deps } = wipeWith({ lockEnabled: async () => false });
    await render(<DeleteAllDataSection wipe={wipe} />);
    await fireEvent.press(screen.getByTestId('delete-all-open'));

    await waitFor(() => expect(screen.getByTestId('delete-all-locked')).toHaveTextContent(/Turn on the app lock first/));
    expect(screen.queryByLabelText('Digit 1')).toBeNull();
    expect(screen.queryByTestId('delete-all-confirm')).toBeNull();
    expect(screen.queryByTestId('delete-all-phrase')).toBeNull();
    expect(deps.checkPin).not.toHaveBeenCalled();
    expect(deps.removeFiles).not.toHaveBeenCalled();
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
