import { createAppLock } from '@/lock';
import { ATTEMPTS_ITEM, BIOMETRICS_ITEM, PIN_ITEM } from '@/lock/app-lock';

import { fakeBackend } from './lock-test-backend';

async function lockWithPin(pin = '1234') {
  const backend = fakeBackend();
  const lock = createAppLock(backend);
  await lock.enable(pin);
  return { backend, lock };
}

describe('turning the lock on', () => {
  it('is off by default', async () => {
    const lock = createAppLock(fakeBackend());
    expect(await lock.getStatus()).toEqual({ enabled: false, biometrics: false });
  });

  it('stores only a PBKDF2 record, never the PIN', async () => {
    const { backend, lock } = await lockWithPin('583920');
    expect(await lock.getStatus()).toEqual({ enabled: true, biometrics: false });
    const record = backend.items.get(PIN_ITEM)!;
    expect(record).toMatch(/^pbkdf2-sha256\$600000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    for (const value of backend.items.values()) expect(value).not.toContain('583920');
  });

  it('refuses an invalid PIN and a second enable', async () => {
    const lock = createAppLock(fakeBackend());
    await expect(lock.enable('12')).rejects.toThrow('4 to 8 digits');
    await lock.enable('1234');
    await expect(lock.enable('5678')).rejects.toThrow('already on');
  });

  it('clears old attempts and biometrics', async () => {
    const backend = fakeBackend(
      new Map([
        [ATTEMPTS_ITEM, '{"v":1,"failures":7,"last":1}'],
        [BIOMETRICS_ITEM, '1'],
      ]),
    );
    const lock = createAppLock(backend);
    await lock.enable('1234');
    expect(backend.items.has(ATTEMPTS_ITEM)).toBe(false);
    expect(await lock.getStatus()).toEqual({ enabled: true, biometrics: false });
  });
});

describe('checking a PIN', () => {
  it('accepts the right PIN and clears the count', async () => {
    const { backend, lock } = await lockWithPin();
    expect(await lock.checkPin('9999')).toEqual({ ok: false, reason: 'wrong', retryAfterMs: 0 });
    expect(await lock.checkPin('1234')).toEqual({ ok: true });
    expect(backend.items.has(ATTEMPTS_ITEM)).toBe(false);
  });

  it('waits longer after each wrong PIN from the fourth on', async () => {
    const { backend, lock } = await lockWithPin();
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const result = await lock.checkPin('0000');
      expect(result.ok).toBe(false);
      waits.push((result as { retryAfterMs: number }).retryAfterMs);
      backend.clock.now += waits[i];
    }
    expect(waits).toEqual([0, 0, 0, 30_000, 60_000, 300_000]);
  });

  it('does not check the PIN during the wait, not even the right one', async () => {
    const { backend, lock } = await lockWithPin();
    for (let i = 0; i < 4; i++) await lock.checkPin('0000');
    backend.derive.mockClear();
    backend.clock.now += 10_000;
    expect(await lock.checkPin('1234')).toEqual({ ok: false, reason: 'wait', retryAfterMs: 20_000 });
    expect(backend.derive).not.toHaveBeenCalled();
    backend.clock.now += 20_000;
    expect(await lock.checkPin('1234')).toEqual({ ok: true });
  });

  it('keeps the wait across a restart', async () => {
    const { backend, lock } = await lockWithPin();
    for (let i = 0; i < 4; i++) await lock.checkPin('0000');
    // A new process: a new store object on the same stored items, 5 s later.
    const later = fakeBackend(backend.items);
    later.clock.now = backend.clock.now + 5_000;
    const again = createAppLock(later);
    expect(await again.getRetryAfter()).toBe(25_000);
    expect(await again.checkPin('1234')).toEqual({ ok: false, reason: 'wait', retryAfterMs: 25_000 });
  });

  it('counts the attempt before the slow check, so killing the app does not skip it', async () => {
    const { backend, lock } = await lockWithPin();
    for (let i = 0; i < 3; i++) await lock.checkPin('0000');
    backend.derive.mockImplementationOnce(() => new Promise<string>(() => {})); // the app dies here
    void lock.checkPin('0000');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.parse(backend.items.get(ATTEMPTS_ITEM)!)).toMatchObject({ failures: 4 });
    const restarted = fakeBackend(backend.items);
    restarted.clock.now = backend.clock.now;
    expect(await createAppLock(restarted).getRetryAfter()).toBe(30_000);
  });

  it('runs one check at a time', async () => {
    const { backend, lock } = await lockWithPin();
    for (let i = 0; i < 3; i++) await lock.checkPin('0000');
    const [a, b] = await Promise.all([lock.checkPin('0000'), lock.checkPin('1234')]);
    expect(a).toEqual({ ok: false, reason: 'wrong', retryAfterMs: 30_000 });
    expect(b).toEqual({ ok: false, reason: 'wait', retryAfterMs: 30_000 });
    expect(backend.items.has(ATTEMPTS_ITEM)).toBe(true);
  });

  it('fails when the lock is off', async () => {
    await expect(createAppLock(fakeBackend()).checkPin('1234')).rejects.toThrow('off');
  });

  it('passes a storage error on', async () => {
    const { backend, lock } = await lockWithPin();
    (backend.writeItem as jest.Mock).mockRejectedValueOnce(new Error('keystore'));
    await expect(lock.checkPin('1234')).rejects.toThrow('keystore');
    // The queue keeps working after a failure.
    expect(await lock.checkPin('1234')).toEqual({ ok: true });
  });
});

describe('changing the PIN and turning the lock off', () => {
  it('changes the PIN only with the current one', async () => {
    const { backend, lock } = await lockWithPin('1234');
    const before = backend.items.get(PIN_ITEM);
    expect(await lock.changePin('1111', '5678')).toMatchObject({ ok: false, reason: 'wrong' });
    expect(backend.items.get(PIN_ITEM)).toBe(before);
    expect(await lock.changePin('1234', '5678')).toEqual({ ok: true });
    expect(await lock.checkPin('5678')).toEqual({ ok: true });
    expect(await lock.checkPin('1234')).toMatchObject({ ok: false, reason: 'wrong' });
  });

  it('rejects an invalid new PIN before checking the current one', async () => {
    const { backend, lock } = await lockWithPin('1234');
    backend.derive.mockClear();
    await expect(lock.changePin('1234', '12')).rejects.toThrow('4 to 8 digits');
    expect(backend.derive).not.toHaveBeenCalled();
  });

  it('turns off only with the PIN, and forgets PIN, attempts and biometrics', async () => {
    const { backend, lock } = await lockWithPin('1234');
    await lock.setBiometrics(true);
    expect(await lock.disable('4321')).toMatchObject({ ok: false, reason: 'wrong' });
    expect(await lock.getStatus()).toEqual({ enabled: true, biometrics: true });
    expect(await lock.disable('1234')).toEqual({ ok: true });
    expect(await lock.getStatus()).toEqual({ enabled: false, biometrics: false });
    expect(backend.items.size).toBe(0);
  });

  it('applies the wrong-PIN wait to turning off too', async () => {
    const { backend, lock } = await lockWithPin('1234');
    for (let i = 0; i < 4; i++) await lock.disable('0000');
    expect(await lock.disable('1234')).toEqual({ ok: false, reason: 'wait', retryAfterMs: 30_000 });
    expect(backend.items.has(PIN_ITEM)).toBe(true);
  });
});

describe('biometrics', () => {
  it('needs a PIN first', async () => {
    await expect(createAppLock(fakeBackend()).setBiometrics(true)).rejects.toThrow('off');
  });

  it('is switched on only after a successful prompt', async () => {
    const { backend, lock } = await lockWithPin();
    backend.biometricResults.push({ ok: false, reason: 'cancelled' });
    expect(await lock.setBiometrics(true)).toEqual({ ok: false, reason: 'cancelled' });
    expect(await lock.getStatus()).toEqual({ enabled: true, biometrics: false });
    expect(await lock.setBiometrics(true)).toEqual({ ok: true });
    expect(await lock.getStatus()).toEqual({ enabled: true, biometrics: true });
    expect(await lock.setBiometrics(false)).toEqual({ ok: true });
    expect(await lock.getStatus()).toEqual({ enabled: true, biometrics: false });
  });

  it('is not offered without an enrolled fingerprint', async () => {
    const { backend, lock } = await lockWithPin();
    backend.availability = 'not-enrolled';
    expect(await lock.setBiometrics(true)).toEqual({ ok: false, reason: 'unavailable' });
    expect(backend.authenticateWithBiometrics).not.toHaveBeenCalled();
  });

  it('unlocks with a fingerprint only when allowed, and then clears the wrong-PIN count', async () => {
    const { backend, lock } = await lockWithPin();
    expect(await lock.unlockWithBiometrics()).toEqual({ ok: false, reason: 'unavailable' });
    expect(backend.authenticateWithBiometrics).not.toHaveBeenCalled();
    await lock.setBiometrics(true);
    for (let i = 0; i < 4; i++) await lock.checkPin('0000');
    expect(await lock.unlockWithBiometrics()).toEqual({ ok: true });
    expect(backend.authenticateWithBiometrics).toHaveBeenLastCalledWith({
      title: 'Unlock with fingerprint',
      cancelLabel: 'Use PIN',
    });
    expect(await lock.getRetryAfter()).toBe(0);
  });

  it('keeps the count after a failed fingerprint', async () => {
    const { backend, lock } = await lockWithPin();
    await lock.setBiometrics(true);
    for (let i = 0; i < 4; i++) await lock.checkPin('0000');
    backend.biometricResults.push({ ok: false, reason: 'lockout' });
    expect(await lock.unlockWithBiometrics()).toEqual({ ok: false, reason: 'lockout' });
    expect(await lock.getRetryAfter()).toBe(30_000);
  });

  it('does not prompt when the fingerprint was removed from the device', async () => {
    const { backend, lock } = await lockWithPin();
    await lock.setBiometrics(true);
    backend.authenticateWithBiometrics.mockClear();
    backend.availability = 'not-enrolled';
    expect(await lock.unlockWithBiometrics()).toEqual({ ok: false, reason: 'unavailable' });
    expect(backend.authenticateWithBiometrics).not.toHaveBeenCalled();
  });
});
