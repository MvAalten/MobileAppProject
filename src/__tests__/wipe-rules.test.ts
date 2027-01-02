import { createWipe, phraseMatches, wipePlan, WIPE_PHRASE, type WipeDeps } from '@/wipe';

// The wipe's rules are device-free. This mock throws if anything loads the device platform.
jest.mock('@/platform', () => {
  throw new Error('the device platform was loaded by a device-free wipe module');
});

const NAMES = {
  databaseName: 'fitness.db',
  backupFolderName: 'db-backups',
  keyItemName: 'sqlcipher_key_v1',
  snapshotPrefix: 'backup-export-',
};

/** Fakes that record every call in order, so the tests can check the sequence. */
function fakeDeps(overrides: Partial<WipeDeps> = {}) {
  const calls: string[] = [];
  const deps: WipeDeps = {
    lockEnabled: jest.fn(async () => {
      calls.push('lockEnabled');
      return true;
    }),
    checkPin: jest.fn(async () => {
      calls.push('checkPin');
      return { ok: true as const };
    }),
    removeFiles: jest.fn(async () => {
      calls.push('removeFiles');
    }),
    removeKey: jest.fn(async () => {
      calls.push('removeKey');
    }),
    ...overrides,
  };
  return { deps, calls };
}

const RIGHT = { pin: '1234', phrase: WIPE_PHRASE };

describe('the typed phrase', () => {
  it('accepts only the exact phrase, case sensitive, no trimming', () => {
    expect(phraseMatches('DELETE')).toBe(true);
    for (const wrong of ['delete', 'Delete', ' DELETE', 'DELETE ', 'DELET', 'DELETED', '']) {
      expect(phraseMatches(wrong)).toBe(false);
    }
  });
});

describe('the wipe plan', () => {
  it('runs the files step before the key step, and names the database, backups and key', () => {
    const plan = wipePlan(NAMES);
    expect(plan.map((step) => step.id)).toEqual(['files', 'key']);
    const files = plan[0].targets.join('\n');
    expect(files).toContain('fitness.db');
    expect(files).toContain('db-backups/');
    expect(files).toContain('cache/tmp/');
    expect(files).toContain('backup-export-*');
    expect(plan[1].targets.join('\n')).toContain('sqlcipher_key_v1');
  });
});

describe('refusals: nothing is removed', () => {
  it('refuses a wrong phrase before it checks the PIN (no attempt is counted)', async () => {
    const { deps, calls } = fakeDeps();
    const result = await createWipe(deps).wipeAllData({ pin: '1234', phrase: 'delete' });
    expect(result).toEqual({ status: 'refused', reason: 'phrase', retryAfterMs: 0 });
    expect(calls).toEqual([]);
  });

  it('refuses when the app lock is off, since the PIN is the gate', async () => {
    const { deps, calls } = fakeDeps({ lockEnabled: async () => false });
    const result = await createWipe(deps).wipeAllData(RIGHT);
    expect(result).toEqual({ status: 'refused', reason: 'lock-off', retryAfterMs: 0 });
    expect(calls).toEqual([]);
  });

  it('refuses a wrong PIN and reports the wait', async () => {
    const { deps, calls } = fakeDeps({
      checkPin: async () => {
        calls.push('checkPin');
        return { ok: false, reason: 'wrong', retryAfterMs: 30_000 };
      },
    });
    const result = await createWipe(deps).wipeAllData(RIGHT);
    expect(result).toEqual({ status: 'refused', reason: 'wrong-pin', retryAfterMs: 30_000 });
    expect(calls).toEqual(['lockEnabled', 'checkPin']);
    expect(deps.removeFiles).not.toHaveBeenCalled();
    expect(deps.removeKey).not.toHaveBeenCalled();
  });

  it('refuses during a PIN wait, without removing anything', async () => {
    const { deps } = fakeDeps({
      checkPin: async () => ({ ok: false, reason: 'wait', retryAfterMs: 60_000 }),
    });
    const result = await createWipe(deps).wipeAllData(RIGHT);
    expect(result).toEqual({ status: 'refused', reason: 'wait', retryAfterMs: 60_000 });
    expect(deps.removeFiles).not.toHaveBeenCalled();
    expect(deps.removeKey).not.toHaveBeenCalled();
  });
});

describe('the run', () => {
  it('removes the files, then the key, in that order, and reports wiped', async () => {
    const { deps, calls } = fakeDeps();
    const result = await createWipe(deps).wipeAllData(RIGHT);
    expect(result).toEqual({ status: 'wiped' });
    expect(calls).toEqual(['lockEnabled', 'checkPin', 'removeFiles', 'removeKey']);
  });

  it('keeps the key when the file step fails, and says which step failed', async () => {
    const { deps } = fakeDeps({
      removeFiles: async () => {
        throw new Error('disk error at /data/fitness.db');
      },
    });
    const result = await createWipe(deps).wipeAllData(RIGHT);
    expect(result).toMatchObject({ status: 'failed', step: 'files' });
    expect(deps.removeKey).not.toHaveBeenCalled();
    // The message says nothing was confirmed deleted, and does not repeat the raw error.
    if (result.status !== 'failed') throw new Error('expected a failure');
    expect(result.message).toMatch(/Nothing is confirmed deleted/);
    expect(result.message).not.toContain('disk error');
  });

  it('reports the key step when only the key removal fails, so a retry can finish', async () => {
    let keyCalls = 0;
    const { deps } = fakeDeps({
      removeKey: async () => {
        keyCalls += 1;
        if (keyCalls === 1) throw new Error('keystore busy');
      },
    });
    const wipe = createWipe(deps);
    const first = await wipe.wipeAllData(RIGHT);
    expect(first).toMatchObject({ status: 'failed', step: 'key' });
    expect(deps.removeFiles).toHaveBeenCalledTimes(1);

    const retry = await wipe.wipeAllData(RIGHT);
    expect(retry).toEqual({ status: 'wiped' });
    expect(deps.removeFiles).toHaveBeenCalledTimes(2);
  });

  it('fails at the pin step when the PIN cannot be checked, and removes nothing', async () => {
    const { deps } = fakeDeps({
      checkPin: async () => {
        throw new Error('secure store read failed');
      },
    });
    const result = await createWipe(deps).wipeAllData(RIGHT);
    expect(result).toMatchObject({ status: 'failed', step: 'pin' });
    expect(deps.removeFiles).not.toHaveBeenCalled();
  });

  it('is single-flight: a second call while one runs does nothing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps } = fakeDeps({
      removeFiles: jest.fn(() => gate),
    });
    const wipe = createWipe(deps);
    const first = wipe.wipeAllData(RIGHT);
    const second = await wipe.wipeAllData(RIGHT);
    expect(second).toEqual({ status: 'busy' });
    release();
    expect(await first).toEqual({ status: 'wiped' });
    expect(deps.removeFiles).toHaveBeenCalledTimes(1);
    expect(deps.removeKey).toHaveBeenCalledTimes(1);
  });
});
