import { fireEvent, render, screen } from '@testing-library/react-native';

import { AppLockSettings } from '@/components/app-lock-settings';
import { AppLockContext } from '@/hooks/use-app-lock';
import { createAppLock, type LockStatus } from '@/lock';
import { ATTEMPTS_ITEM, BIOMETRICS_ITEM, PIN_ITEM } from '@/lock/app-lock';

import { fakeBackend, type FakeBackend } from './lock-test-backend';

jest.setTimeout(30_000);

async function renderSettings(backend: FakeBackend, supported = true) {
  const appLock = createAppLock(backend);
  const settingsChanged = jest.fn<void, [LockStatus]>();
  await render(
    <AppLockContext.Provider value={{ appLock, supported, settingsChanged }}>
      <AppLockSettings />
    </AppLockContext.Provider>,
  );
  return { appLock, settingsChanged };
}

async function enterPin(pin: string) {
  for (const digit of pin) await fireEvent.press(screen.getByLabelText(`Digit ${digit}`));
  await fireEvent.press(screen.getByLabelText('OK'));
}

async function backendWithPin(pin = '2580') {
  const backend = fakeBackend();
  await createAppLock(backend).enable(pin);
  return backend;
}

describe('App lock settings', () => {
  it('says when the lock is not available', async () => {
    await renderSettings(fakeBackend(), false);
    expect(screen.getByTestId('app-lock-status')).toHaveTextContent(/not available on this device/);
    expect(screen.queryByText('Turn on app lock')).toBeNull();
  });

  it('is off by default', async () => {
    await renderSettings(fakeBackend());
    expect(await screen.findByText('App lock: off')).toBeOnTheScreen();
    expect(screen.getByText('Turn on app lock')).toBeOnTheScreen();
  });

  it('turns on after the same PIN twice, and warns there is no reset', async () => {
    const backend = fakeBackend();
    const { settingsChanged } = await renderSettings(backend);
    await fireEvent.press(await screen.findByText('Turn on app lock'));
    expect(screen.getByText('Choose a PIN of 4 to 8 digits.')).toBeOnTheScreen();
    expect(screen.getByText(/cannot be reset/)).toBeOnTheScreen();
    expect(screen.getByLabelText('OK')).toBeDisabled();
    await enterPin('135790');
    expect(screen.getByText('Enter the same PIN again.')).toBeOnTheScreen();
    await enterPin('135790');
    expect(await screen.findByText('App lock: on')).toBeOnTheScreen();
    expect(screen.getByText('App lock is on.')).toBeOnTheScreen();
    expect(settingsChanged).toHaveBeenLastCalledWith({ enabled: true, biometrics: false });
    expect(backend.items.get(PIN_ITEM)).toMatch(/^pbkdf2-sha256\$/);
    expect(screen.getByText(/after 30 s in the background/)).toBeOnTheScreen();
  });

  it('starts over when the two PINs differ', async () => {
    const backend = fakeBackend();
    await renderSettings(backend);
    await fireEvent.press(await screen.findByText('Turn on app lock'));
    await enterPin('1111');
    await enterPin('2222');
    expect(screen.getByText('The PINs did not match. Choose a PIN again.')).toBeOnTheScreen();
    expect(screen.getByText('Choose a PIN of 4 to 8 digits.')).toBeOnTheScreen();
    expect(backend.items.has(PIN_ITEM)).toBe(false);
  });

  it('accepts at most 8 digits, and the delete key removes one', async () => {
    await renderSettings(fakeBackend());
    await fireEvent.press(await screen.findByText('Turn on app lock'));
    for (const digit of '123456789') await fireEvent.press(screen.getByLabelText(`Digit ${digit}`));
    expect(screen.getByTestId('pin-dots').props.accessibilityLabel).toBe('8 of 8 digits entered');
    await fireEvent.press(screen.getByLabelText('Delete digit'));
    expect(screen.getByTestId('pin-dots').props.accessibilityLabel).toBe('7 of 8 digits entered');
  });

  it('can be cancelled without changes', async () => {
    const backend = fakeBackend();
    await renderSettings(backend);
    await fireEvent.press(await screen.findByText('Turn on app lock'));
    await enterPin('1234');
    await fireEvent.press(screen.getByText('Cancel'));
    expect(screen.getByText('App lock: off')).toBeOnTheScreen();
    expect(backend.items.size).toBe(0);
  });

  it('turns off only with the right PIN', async () => {
    const backend = await backendWithPin();
    const { settingsChanged } = await renderSettings(backend);
    await fireEvent.press(await screen.findByText('Turn off app lock'));
    expect(screen.getByText('Enter your PIN to turn off the app lock.')).toBeOnTheScreen();
    await enterPin('0000');
    expect(await screen.findByText('Wrong PIN.')).toBeOnTheScreen();
    expect(backend.items.has(PIN_ITEM)).toBe(true);
    await enterPin('2580');
    expect(await screen.findByText('App lock: off')).toBeOnTheScreen();
    expect(settingsChanged).toHaveBeenLastCalledWith({ enabled: false, biometrics: false });
    expect(backend.items.size).toBe(0);
  });

  it('shows the wrong-PIN wait in Settings too', async () => {
    const backend = await backendWithPin();
    backend.items.set(ATTEMPTS_ITEM, JSON.stringify({ v: 1, failures: 3, last: backend.clock.now }));
    await renderSettings(backend);
    await fireEvent.press(await screen.findByText('Turn off app lock'));
    await enterPin('0000');
    expect(await screen.findByText('Wrong PIN. Try again in 30 s.')).toBeOnTheScreen();
    await enterPin('2580');
    expect(await screen.findByText('Too many wrong PINs. Try again in 30 s.')).toBeOnTheScreen();
    expect(backend.items.has(PIN_ITEM)).toBe(true);
  });

  it('changes the PIN: current, new, new again', async () => {
    const backend = await backendWithPin();
    const appLock = createAppLock(backend);
    await renderSettings(backend);
    await fireEvent.press(await screen.findByText('Change PIN'));
    expect(screen.getByText('Enter your current PIN.')).toBeOnTheScreen();
    await enterPin('1111');
    expect(await screen.findByText('Wrong PIN.')).toBeOnTheScreen();
    await enterPin('2580');
    expect(await screen.findByText('Choose a new PIN of 4 to 8 digits.')).toBeOnTheScreen();
    await enterPin('97531');
    expect(screen.getByText('Enter the new PIN again.')).toBeOnTheScreen();
    await enterPin('97530');
    expect(screen.getByText('The PINs did not match. Choose a new PIN again.')).toBeOnTheScreen();
    await enterPin('97531');
    await enterPin('97531');
    expect(await screen.findByText('PIN changed.')).toBeOnTheScreen();
    expect(await appLock.checkPin('97531')).toEqual({ ok: true });
    expect(await appLock.checkPin('2580')).toMatchObject({ ok: false, reason: 'wrong' });
  });

  it('switches fingerprint unlock on after a successful prompt, and off again', async () => {
    const backend = await backendWithPin();
    const { settingsChanged } = await renderSettings(backend);
    const toggle = await screen.findByLabelText('Unlock with fingerprint');
    expect(toggle.props.value).toBe(false);
    await fireEvent(toggle, 'valueChange', true);
    expect(await screen.findByLabelText('Unlock with fingerprint')).toHaveProp('value', true);
    expect(backend.items.get(BIOMETRICS_ITEM)).toBe('1');
    expect(settingsChanged).toHaveBeenLastCalledWith({ enabled: true, biometrics: true });
    await fireEvent(screen.getByLabelText('Unlock with fingerprint'), 'valueChange', false);
    expect(backend.items.has(BIOMETRICS_ITEM)).toBe(false);
    expect(settingsChanged).toHaveBeenLastCalledWith({ enabled: true, biometrics: false });
  });

  it('leaves fingerprint unlock off when the prompt is cancelled', async () => {
    const backend = await backendWithPin();
    backend.biometricResults.push({ ok: false, reason: 'cancelled' });
    const { settingsChanged } = await renderSettings(backend);
    await fireEvent(await screen.findByLabelText('Unlock with fingerprint'), 'valueChange', true);
    expect(backend.authenticateWithBiometrics).toHaveBeenCalled();
    expect(screen.getByLabelText('Unlock with fingerprint')).toHaveProp('value', false);
    expect(backend.items.has(BIOMETRICS_ITEM)).toBe(false);
    expect(settingsChanged).not.toHaveBeenCalled();
  });

  it('asks to enrol a fingerprint first when there is none', async () => {
    const backend = await backendWithPin();
    backend.availability = 'not-enrolled';
    await renderSettings(backend);
    expect(await screen.findByText('To unlock with a fingerprint, add one in Android Settings first.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Unlock with fingerprint')).toBeNull();
  });

  it('hides fingerprint unlock without the hardware, and before a PIN exists', async () => {
    const backend = fakeBackend();
    backend.availability = 'no-hardware';
    await renderSettings(backend);
    await screen.findByText('App lock: off');
    expect(screen.queryByLabelText('Unlock with fingerprint')).toBeNull();
    expect(backend.getBiometricAvailability).not.toHaveBeenCalled();
  });
});
