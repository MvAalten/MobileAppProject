import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Text, type AppStateStatus } from 'react-native';

import { AppLockGate } from '@/components/app-lock-gate';
import { createAppLock, LOCK_TIMEOUT_MS } from '@/lock';
import { ATTEMPTS_ITEM, BIOMETRICS_ITEM } from '@/lock/app-lock';

import { fakeBackend, type FakeBackend } from './lock-test-backend';

jest.setTimeout(30_000);

let appStateHandlers: ((state: AppStateStatus) => void)[] = [];

beforeEach(() => {
  appStateHandlers = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandlers.push(handler as (state: AppStateStatus) => void);
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => jest.restoreAllMocks());

async function appState(state: AppStateStatus) {
  await act(async () => {
    for (const handler of appStateHandlers) handler(state);
  });
}

async function renderGate(backend: FakeBackend, supported = true) {
  const appLock = createAppLock(backend);
  await render(
    <AppLockGate appLock={appLock} supported={supported} now={() => backend.clock.now}>
      <Text>Workout log</Text>
    </AppLockGate>,
  );
  return appLock;
}

async function enterPin(pin: string, submit = 'Unlock') {
  for (const digit of pin) await fireEvent.press(screen.getByLabelText(`Digit ${digit}`));
  await fireEvent.press(screen.getByLabelText(submit));
}

async function backendWithPin(pin = '2580', biometrics = false) {
  const backend = fakeBackend();
  await createAppLock(backend).enable(pin);
  if (biometrics) backend.items.set(BIOMETRICS_ITEM, '1');
  return backend;
}

describe('AppLockGate', () => {
  it('opens the app when the lock is off', async () => {
    await renderGate(fakeBackend());
    expect(await screen.findByText('Workout log')).toBeOnTheScreen();
    expect(screen.queryByTestId('lock-screen')).toBeNull();
  });

  it('opens the app where the lock is not supported, without reading anything', async () => {
    const backend = fakeBackend();
    await renderGate(backend, false);
    expect(await screen.findByText('Workout log')).toBeOnTheScreen();
    expect(backend.readItem).not.toHaveBeenCalled();
  });

  it('shows the lock on a cold start and does not mount the app until the right PIN', async () => {
    await renderGate(await backendWithPin());
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(screen.queryByText('Workout log')).toBeNull();
    expect(screen.getByText(/It cannot be reset/)).toBeOnTheScreen();
    expect(screen.getByText(/"Delete all"/)).toBeOnTheScreen();

    await enterPin('2580');
    expect(await screen.findByText('Workout log')).toBeOnTheScreen();
    expect(screen.queryByTestId('lock-screen')).toBeNull();
  });

  it('draws nothing of the app while the status loads', async () => {
    const backend = await backendWithPin();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const read = backend.readItem as jest.Mock;
    const inner = read.getMockImplementation()!;
    read.mockImplementation(async (name: string) => {
      await gate;
      return inner(name);
    });
    await renderGate(backend);
    expect(screen.getByTestId('lock-loading')).toBeOnTheScreen();
    expect(screen.queryByText('Workout log')).toBeNull();
    await act(async () => release());
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
  });

  it('says "Wrong PIN" and then waits, with the keys off', async () => {
    const backend = await backendWithPin();
    await renderGate(backend);
    await screen.findByTestId('lock-screen');
    for (let i = 0; i < 3; i++) {
      await enterPin('1111');
      expect(await screen.findByText('Wrong PIN.')).toBeOnTheScreen();
      expect(screen.queryByTestId('lock-wait')).toBeNull();
    }
    await enterPin('1111');
    expect(await screen.findByText('Try again in 30 s.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Digit 1')).toBeDisabled();
    expect(screen.queryByText('Workout log')).toBeNull();
  });

  it('keeps the wait after a restart', async () => {
    const backend = await backendWithPin();
    backend.items.set(ATTEMPTS_ITEM, JSON.stringify({ v: 1, failures: 5, last: backend.clock.now - 15_000 }));
    await renderGate(backend);
    expect(await screen.findByText('Try again in 45 s.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Digit 2')).toBeDisabled();
  });

  it('locks again after 30 s in the background and hides the app underneath', async () => {
    const backend = await backendWithPin();
    await renderGate(backend);
    await screen.findByTestId('lock-screen');
    await enterPin('2580');
    await screen.findByText('Workout log');

    await appState('background');
    backend.clock.now += LOCK_TIMEOUT_MS - 1;
    await appState('active');
    expect(screen.queryByTestId('lock-screen')).toBeNull();

    await appState('background');
    backend.clock.now += LOCK_TIMEOUT_MS;
    await appState('active');
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    // Still mounted (no lost state), but hidden from screen readers and touches.
    const content = screen.getByTestId('app-content', { includeHiddenElements: true });
    expect(content.props.accessibilityElementsHidden).toBe(true);
    expect(content.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(content.props.pointerEvents).toBe('none');

    await enterPin('2580');
    await screen.findByText('Workout log');
    expect(screen.getByTestId('app-content').props.accessibilityElementsHidden).toBe(false);
  });

  it('offers the fingerprint at once when it is allowed', async () => {
    const backend = await backendWithPin('2580', true);
    await renderGate(backend);
    expect(await screen.findByText('Workout log')).toBeOnTheScreen();
    expect(backend.authenticateWithBiometrics).toHaveBeenCalledTimes(1);
  });

  it('falls back to the PIN when the fingerprint is cancelled', async () => {
    const backend = await backendWithPin('2580', true);
    backend.biometricResults.push({ ok: false, reason: 'cancelled' });
    await renderGate(backend);
    await screen.findByTestId('lock-screen');
    expect(screen.getByText('Use fingerprint')).toBeOnTheScreen();
    expect(screen.queryByText('Workout log')).toBeNull();
    await enterPin('2580');
    expect(await screen.findByText('Workout log')).toBeOnTheScreen();
  });

  it('can retry the fingerprint with the button', async () => {
    const backend = await backendWithPin('2580', true);
    backend.biometricResults.push({ ok: false, reason: 'lockout' });
    await renderGate(backend);
    expect(await screen.findByText('Too many fingerprint attempts. Use your PIN.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Use fingerprint'));
    expect(await screen.findByText('Workout log')).toBeOnTheScreen();
  });

  it('fails closed when the lock settings cannot be read', async () => {
    const backend = await backendWithPin();
    (backend.readItem as jest.Mock).mockRejectedValueOnce(new Error('keystore'));
    await renderGate(backend);
    expect(await screen.findByText('Could not read the app lock settings.')).toBeOnTheScreen();
    expect(screen.queryByText('Workout log')).toBeNull();
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
  });

  it('shows an error when a PIN check fails, and stays locked', async () => {
    const backend = await backendWithPin();
    await renderGate(backend);
    await screen.findByTestId('lock-screen');
    (backend.writeItem as jest.Mock).mockRejectedValueOnce(new Error('keystore'));
    await enterPin('2580');
    expect(await screen.findByText('Could not check the PIN. Try again.')).toBeOnTheScreen();
    expect(screen.queryByText('Workout log')).toBeNull();
  });
});
