import { initialLockState, LOCK_TIMEOUT_MS, lockReducer, type LockEvent, type LockState } from '@/lock';

function run(events: LockEvent[], from: LockState = initialLockState): LockState {
  return events.reduce(lockReducer, from);
}

const unlockedWithLock = run([{ type: 'loaded', enabled: true, biometrics: false }, { type: 'unlocked' }]);

describe('lock state', () => {
  it('starts loading, with nothing of the app mounted', () => {
    expect(initialLockState).toMatchObject({ phase: 'loading', contentReady: false });
  });

  it('opens the app at once when the lock is off', () => {
    expect(run([{ type: 'loaded', enabled: false, biometrics: false }])).toMatchObject({
      phase: 'unlocked',
      enabled: false,
      contentReady: true,
    });
  });

  it('shows the lock on a cold start when the lock is on, without mounting the app', () => {
    expect(run([{ type: 'loaded', enabled: true, biometrics: true }])).toMatchObject({
      phase: 'locked',
      enabled: true,
      biometrics: true,
      contentReady: false,
      lockCount: 1,
    });
  });

  it('mounts the app after the unlock', () => {
    expect(unlockedWithLock).toMatchObject({ phase: 'unlocked', contentReady: true });
  });

  it('fails closed when the status cannot be read, and can retry', () => {
    const failed = run([{ type: 'load-failed' }]);
    expect(failed).toMatchObject({ phase: 'error', contentReady: false });
    expect(run([{ type: 'retry' }], failed).phase).toBe('loading');
    expect(run([{ type: 'retry' }], unlockedWithLock)).toBe(unlockedWithLock);
  });

  it('locks again after the timeout in the background', () => {
    const state = run(
      [
        { type: 'background', at: 1_000 },
        { type: 'foreground', at: 1_000 + LOCK_TIMEOUT_MS },
      ],
      unlockedWithLock,
    );
    expect(state).toMatchObject({ phase: 'locked', contentReady: true, backgroundAt: null, lockCount: 2 });
  });

  it('stays unlocked after a shorter time in the background', () => {
    const state = run(
      [
        { type: 'background', at: 1_000 },
        { type: 'foreground', at: 1_000 + LOCK_TIMEOUT_MS - 1 },
      ],
      unlockedWithLock,
    );
    expect(state).toMatchObject({ phase: 'unlocked', backgroundAt: null });
  });

  it('measures from the first background event', () => {
    const state = run(
      [
        { type: 'background', at: 1_000 },
        { type: 'background', at: 20_000 },
        { type: 'foreground', at: 31_000 },
      ],
      unlockedWithLock,
    );
    expect(state.phase).toBe('locked');
  });

  it('locks if the clock went backwards while away', () => {
    const state = run(
      [
        { type: 'background', at: 50_000 },
        { type: 'foreground', at: 10_000 },
      ],
      unlockedWithLock,
    );
    expect(state.phase).toBe('locked');
  });

  it('does not lock when the lock is off', () => {
    const off = run([{ type: 'loaded', enabled: false, biometrics: false }]);
    const state = run(
      [
        { type: 'background', at: 0 },
        { type: 'foreground', at: 10 * LOCK_TIMEOUT_MS },
      ],
      off,
    );
    expect(state.phase).toBe('unlocked');
  });

  it('ignores app-state events while locked or loading', () => {
    const locked = run([{ type: 'loaded', enabled: true, biometrics: false }]);
    expect(run([{ type: 'background', at: 0 }], locked)).toBe(locked);
    expect(run([{ type: 'foreground', at: 99_999 }], locked)).toBe(locked);
    expect(run([{ type: 'background', at: 0 }])).toBe(initialLockState);
  });

  it('ignores a foreground without a background', () => {
    expect(run([{ type: 'foreground', at: 99_999 }], unlockedWithLock)).toBe(unlockedWithLock);
  });

  it('follows Settings: on, biometrics, off', () => {
    const off = run([{ type: 'loaded', enabled: false, biometrics: false }]);
    const on = run([{ type: 'settings-changed', enabled: true, biometrics: false }], off);
    expect(on).toMatchObject({ phase: 'unlocked', enabled: true });
    const locked = run(
      [
        { type: 'background', at: 0 },
        { type: 'foreground', at: LOCK_TIMEOUT_MS },
      ],
      on,
    );
    expect(locked.phase).toBe('locked');
    const bio = run([{ type: 'settings-changed', enabled: true, biometrics: true }], on);
    expect(bio.biometrics).toBe(true);
    expect(run([{ type: 'settings-changed', enabled: false, biometrics: true }], bio)).toMatchObject({
      enabled: false,
      biometrics: false,
    });
  });

  it('ignores unlocked when not locked, and loaded after loading', () => {
    expect(run([{ type: 'unlocked' }], unlockedWithLock)).toBe(unlockedWithLock);
    expect(run([{ type: 'unlocked' }]).phase).toBe('loading');
    expect(run([{ type: 'loaded', enabled: true, biometrics: false }], unlockedWithLock)).toBe(unlockedWithLock);
  });
});
