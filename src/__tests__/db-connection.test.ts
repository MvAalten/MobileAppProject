import { forgetDatabaseForTests, getDatabase } from '@/db/connection';
import { openDatabase, type Database } from '@/db/database';
import { DatabaseKeyMissingError, type KeyProvider } from '@/db/key-provider';

// A real op-sqlite import fails under Jest, so the native wrapper is replaced.
jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
  databaseFileExists: jest.fn(),
}));

type Open = typeof openDatabase;

/** A stand-in Database; `close` exists only so a test can prove nobody calls it. */
function makeDatabase() {
  return { execute: jest.fn(), close: jest.fn() } as unknown as Database & { close: jest.Mock };
}

function makeProvider(getKey: () => Promise<string> = async () => 'k'.repeat(64)) {
  return { getKey: jest.fn(getKey) } as unknown as KeyProvider & { getKey: jest.Mock };
}

beforeEach(() => {
  forgetDatabaseForTests();
});

afterAll(() => {
  forgetDatabaseForTests();
});

describe('getDatabase', () => {
  it('shares one in-flight open between concurrent calls and returns the same object', async () => {
    const db = makeDatabase();
    let finish!: (value: Database) => void;
    const open = jest.fn(() => new Promise<Database>((resolve) => (finish = resolve)));
    const provider = makeProvider();

    const first = getDatabase(provider, open as unknown as Open);
    const second = getDatabase(provider, open as unknown as Open);
    expect(second).toBe(first);

    // Let the key lookup finish so open starts, then finish the open.
    await Promise.resolve();
    await Promise.resolve();
    finish(db);
    await expect(first).resolves.toBe(db);
    await expect(second).resolves.toBe(db);

    expect(provider.getKey).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('k'.repeat(64));
  });

  it('rejects every sharing caller on a failed open, then retries from the start and can succeed', async () => {
    const db = makeDatabase();
    const boom = new Error('open failed');
    const open = jest.fn().mockRejectedValueOnce(boom).mockResolvedValueOnce(db);
    const provider = makeProvider();

    const first = getDatabase(provider, open as unknown as Open);
    const second = getDatabase(provider, open as unknown as Open);
    await expect(first).rejects.toBe(boom);
    await expect(second).rejects.toBe(boom);

    const retry = getDatabase(provider, open as unknown as Open);
    expect(retry).not.toBe(first);
    await expect(retry).resolves.toBe(db);
    expect(provider.getKey).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('also clears the state when the key lookup fails other than by a missing key', async () => {
    const db = makeDatabase();
    const provider = makeProvider();
    provider.getKey.mockRejectedValueOnce(new Error('keystore down'));
    const open = jest.fn().mockResolvedValue(db);

    await expect(getDatabase(provider, open as unknown as Open)).rejects.toThrow('keystore down');
    expect(open).not.toHaveBeenCalled();
    await expect(getDatabase(provider, open as unknown as Open)).resolves.toBe(db);
  });

  it('opens nothing when the key is missing, and keeps asking on the next call', async () => {
    const provider = makeProvider(async () => {
      throw new DatabaseKeyMissingError();
    });
    const open = jest.fn();

    await expect(getDatabase(provider, open as unknown as Open)).rejects.toBeInstanceOf(DatabaseKeyMissingError);
    await expect(getDatabase(provider, open as unknown as Open)).rejects.toBeInstanceOf(DatabaseKeyMissingError);
    expect(open).not.toHaveBeenCalled();
    expect(provider.getKey).toHaveBeenCalledTimes(2);
  });

  it('after success reuses the connection, even with another provider or open function', async () => {
    const db = makeDatabase();
    const open = jest.fn().mockResolvedValue(db);
    const provider = makeProvider();
    await getDatabase(provider, open as unknown as Open);

    const otherProvider = makeProvider();
    const otherOpen = jest.fn().mockResolvedValue(makeDatabase());
    await expect(getDatabase(otherProvider, otherOpen as unknown as Open)).resolves.toBe(db);
    await expect(getDatabase()).resolves.toBe(db);

    expect(open).toHaveBeenCalledTimes(1);
    expect(otherOpen).not.toHaveBeenCalled();
    expect(otherProvider.getKey).not.toHaveBeenCalled();
  });

  it('forgetDatabaseForTests resets it, so the next call opens again', async () => {
    const first = makeDatabase();
    const second = makeDatabase();
    const open = jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const provider = makeProvider();

    await expect(getDatabase(provider, open as unknown as Open)).resolves.toBe(first);
    forgetDatabaseForTests();
    await expect(getDatabase(provider, open as unknown as Open)).resolves.toBe(second);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('forgetDatabaseForTests keeps the forgotten connection referenced (not collectable)', async () => {
    // Without a GC hook there is nothing to observe, so the test cannot say anything.
    const gc = (global as { gc?: () => void }).gc ?? enableGc();
    let db: (Database & { close: jest.Mock }) | null = makeDatabase();
    const ref = new WeakRef(db);
    const open = jest.fn().mockResolvedValue(db);
    await getDatabase(makeProvider(), open as unknown as Open);
    forgetDatabaseForTests();
    db = null;
    open.mockReset();

    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      gc();
    }
    expect(ref.deref()).toBeDefined();
  });

  it('never closes the shared connection, on reuse, concurrency, failure or forgetting', async () => {
    const db = makeDatabase();
    const open = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(db);
    const provider = makeProvider();

    await getDatabase(provider, open as unknown as Open).catch(() => undefined);
    await Promise.all([
      getDatabase(provider, open as unknown as Open),
      getDatabase(provider, open as unknown as Open),
    ]);
    await getDatabase(provider, open as unknown as Open);
    forgetDatabaseForTests();
    await getDatabase(provider, open as unknown as Open);

    expect(db.close).not.toHaveBeenCalled();
  });
});

/** Turn on V8's `gc()` without a command line flag, so no extra Jest setup is needed. */
function enableGc(): () => void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const v8 = require('v8') as { setFlagsFromString(flags: string): void };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const vm = require('vm') as { runInNewContext(code: string): unknown };
  v8.setFlagsFromString('--expose-gc');
  return vm.runInNewContext('gc') as () => void;
}
