import {
  DatabaseWipedError,
  forgetDatabaseForTests,
  getDatabase,
  isDatabaseWiped,
  markDatabaseWiped,
  waitForPendingOpen,
} from '@/db/connection';
import type { Database, openDatabase } from '@/db/database';
import { DatabaseKeyMissingError, type KeyProvider } from '@/db/key-provider';

import { collectGarbage } from './helpers/gc';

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
type FakeDatabase = Database & { connection: { execute: jest.Mock; close: jest.Mock } };

/** A Database of the real shape; `connection.close` is there so a test can prove nobody calls it. */
function makeDatabase(): FakeDatabase {
  return {
    connection: { execute: jest.fn(), transaction: jest.fn(), close: jest.fn() },
    cipherVersion: '4',
    schemaVersion: 1,
  };
}

/** A typed `open`: a jest.fn that getDatabase accepts without a cast. */
function makeOpen(impl: (key: string) => Promise<Database> = async () => makeDatabase()) {
  return jest.fn<ReturnType<Open>, Parameters<Open>>(impl);
}

function makeProvider(getKey: () => Promise<string> = async () => 'k'.repeat(64)): KeyProvider & {
  getKey: jest.Mock;
} {
  return { getKey: jest.fn(getKey) };
}

/** Let pending promise callbacks and timers run (the key lookup, then `open`). */
const settle = () => new Promise((resolve) => setImmediate(resolve));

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
    const open = makeOpen(() => new Promise<Database>((resolve) => (finish = resolve)));
    const provider = makeProvider();

    const first = getDatabase(provider, open);
    const second = getDatabase(provider, open);
    expect(second).toBe(first);

    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    finish(db);
    await expect(first).resolves.toBe(db);
    await expect(second).resolves.toBe(db);

    expect(provider.getKey).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('k'.repeat(64));
  });

  it('rejects every sharing caller on a failed open, then retries from the start and can succeed', async () => {
    const db = makeDatabase();
    const boom = new Error('open failed');
    const open = makeOpen().mockRejectedValueOnce(boom).mockResolvedValueOnce(db);
    const provider = makeProvider();

    const first = getDatabase(provider, open);
    const second = getDatabase(provider, open);
    await expect(first).rejects.toBe(boom);
    await expect(second).rejects.toBe(boom);

    const retry = getDatabase(provider, open);
    expect(retry).not.toBe(first);
    await expect(retry).resolves.toBe(db);
    expect(provider.getKey).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('also clears the state when the key lookup fails other than by a missing key', async () => {
    const db = makeDatabase();
    const provider = makeProvider();
    provider.getKey.mockRejectedValueOnce(new Error('keystore down'));
    const open = makeOpen().mockResolvedValue(db);

    await expect(getDatabase(provider, open)).rejects.toThrow('keystore down');
    expect(open).not.toHaveBeenCalled();
    await expect(getDatabase(provider, open)).resolves.toBe(db);
  });

  it('rejects two concurrent callers of a failed key lookup with the same error, then retries', async () => {
    const boom = new Error('keystore down');
    const provider = makeProvider();
    provider.getKey.mockRejectedValueOnce(boom);
    const open = makeOpen();

    const first = getDatabase(provider, open);
    const second = getDatabase(provider, open);
    expect(second).toBe(first);
    await expect(first).rejects.toBe(boom);
    await expect(second).rejects.toBe(boom);
    expect(provider.getKey).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();

    await expect(getDatabase(provider, open)).resolves.toBeDefined();
    expect(provider.getKey).toHaveBeenCalledTimes(2);
  });

  it('opens nothing when the key is missing, and keeps asking on the next call', async () => {
    const provider = makeProvider(async () => {
      throw new DatabaseKeyMissingError();
    });
    const open = makeOpen();

    await expect(getDatabase(provider, open)).rejects.toBeInstanceOf(DatabaseKeyMissingError);
    await expect(getDatabase(provider, open)).rejects.toBeInstanceOf(DatabaseKeyMissingError);
    expect(open).not.toHaveBeenCalled();
    expect(provider.getKey).toHaveBeenCalledTimes(2);
  });

  it('after success reuses the connection, even with another provider or open function', async () => {
    const db = makeDatabase();
    const open = makeOpen().mockResolvedValue(db);
    await getDatabase(makeProvider(), open);

    const otherProvider = makeProvider();
    const otherOpen = makeOpen();
    await expect(getDatabase(otherProvider, otherOpen)).resolves.toBe(db);
    await expect(getDatabase()).resolves.toBe(db);

    expect(open).toHaveBeenCalledTimes(1);
    expect(otherOpen).not.toHaveBeenCalled();
    expect(otherProvider.getKey).not.toHaveBeenCalled();
  });

  it('forgetDatabaseForTests resets it, so the next call opens again', async () => {
    const first = makeDatabase();
    const second = makeDatabase();
    const open = makeOpen().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const provider = makeProvider();

    await expect(getDatabase(provider, open)).resolves.toBe(first);
    forgetDatabaseForTests();
    await expect(getDatabase(provider, open)).resolves.toBe(second);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('forgetDatabaseForTests with nothing shared does nothing and does not throw', async () => {
    expect(() => forgetDatabaseForTests()).not.toThrow();
    expect(() => forgetDatabaseForTests()).not.toThrow();
    const db = makeDatabase();
    await expect(getDatabase(makeProvider(), makeOpen().mockResolvedValue(db))).resolves.toBe(db);
  });

  it('a failure of a forgotten attempt does not clear the newer attempt', async () => {
    const newer = makeDatabase();
    let failFirst!: (error: Error) => void;
    const firstOpen = makeOpen(() => new Promise<Database>((_, reject) => (failFirst = reject)));
    const secondOpen = makeOpen().mockResolvedValue(newer);
    const provider = makeProvider();

    const first = getDatabase(provider, firstOpen);
    const firstSettled = first.catch(() => undefined);
    await settle();
    forgetDatabaseForTests();
    const second = getDatabase(provider, secondOpen);
    expect(second).not.toBe(first);

    failFirst(new Error('late failure'));
    await firstSettled;
    await settle();

    // The newer attempt is still the shared one: no third open.
    const thirdOpen = makeOpen();
    expect(getDatabase(provider, thirdOpen)).toBe(second);
    await expect(second).resolves.toBe(newer);
    expect(thirdOpen).not.toHaveBeenCalled();
    expect(secondOpen).toHaveBeenCalledTimes(1);
  });

  it('forgetDatabaseForTests keeps the forgotten connection referenced (not collectable)', async () => {
    // A weak reference to the connection, made where nothing else in the test holds it.
    async function openAndForget(): Promise<WeakRef<FakeDatabase>> {
      const db = makeDatabase();
      await getDatabase(makeProvider(), makeOpen().mockResolvedValue(db));
      forgetDatabaseForTests();
      return new WeakRef(db);
    }
    const ref = await openAndForget();
    await collectGarbage();
    expect(ref.deref()).toBeDefined();
  });

  it('control: a connection that was never shared is collected', async () => {
    function makeWeak(): WeakRef<FakeDatabase> {
      return new WeakRef(makeDatabase());
    }
    const ref = makeWeak();
    await collectGarbage();
    expect(ref.deref()).toBeUndefined();
  });

  it('never closes the shared connection, on reuse, concurrency, failure or forgetting', async () => {
    const db = makeDatabase();
    const inner = db.connection;
    const open = makeOpen().mockRejectedValueOnce(new Error('x')).mockResolvedValue(db);
    const provider = makeProvider();

    await getDatabase(provider, open).catch(() => undefined);
    await Promise.all([getDatabase(provider, open), getDatabase(provider, open)]);
    await getDatabase(provider, open);
    forgetDatabaseForTests();
    await getDatabase(provider, open);

    expect(inner.close).not.toHaveBeenCalled();
  });
});

describe('after a wipe (markDatabaseWiped)', () => {
  it('blocks every later use in this process: no reuse, and no reopen that would recreate the file', async () => {
    const db = makeDatabase();
    const inner = db.connection;
    const open = makeOpen().mockResolvedValue(db);
    const provider = makeProvider();
    await expect(getDatabase(provider, open)).resolves.toBe(db);

    markDatabaseWiped();
    expect(isDatabaseWiped()).toBe(true);

    const retryOpen = makeOpen();
    await expect(getDatabase(provider, retryOpen)).rejects.toBeInstanceOf(DatabaseWipedError);
    await expect(getDatabase()).rejects.toBeInstanceOf(DatabaseWipedError);
    // Nothing was opened or read again: no key lookup, no open, and the old connection was not closed.
    expect(retryOpen).not.toHaveBeenCalled();
    expect(provider.getKey).toHaveBeenCalledTimes(1);
    expect(inner.close).not.toHaveBeenCalled();
  });

  it('is a no-op on the shared promise when nothing was open yet, and still blocks', async () => {
    markDatabaseWiped();
    const open = makeOpen();
    await expect(getDatabase(makeProvider(), open)).rejects.toBeInstanceOf(DatabaseWipedError);
    expect(open).not.toHaveBeenCalled();
  });

  it('forgetDatabaseForTests (the test restart) clears the wiped state', async () => {
    markDatabaseWiped();
    forgetDatabaseForTests();
    expect(isDatabaseWiped()).toBe(false);
    const db = makeDatabase();
    await expect(getDatabase(makeProvider(), makeOpen().mockResolvedValue(db))).resolves.toBe(db);
  });

  it('a connection obtained before the wipe rejects execute and transaction after it, without reaching the native layer', async () => {
    const db = makeDatabase();
    const inner = db.connection;
    inner.execute.mockResolvedValue({ rows: [] });
    const provider = makeProvider();
    const held = (await getDatabase(provider, makeOpen().mockResolvedValue(db))).connection;

    await expect(held.execute('SELECT 1')).resolves.toEqual({ rows: [] });
    expect(inner.execute).toHaveBeenCalledTimes(1);

    markDatabaseWiped();
    await expect(held.execute('SELECT 1')).rejects.toBeInstanceOf(DatabaseWipedError);
    await expect(held.transaction(async () => undefined)).rejects.toBeInstanceOf(DatabaseWipedError);
    expect(inner.execute).toHaveBeenCalledTimes(1);
    expect(inner.transaction).not.toHaveBeenCalled();
    expect(inner.close).not.toHaveBeenCalled();
  });

  it('a transaction that was already running cannot run SQL after the wipe', async () => {
    const db = makeDatabase();
    const inner = db.connection;
    const innerTx = { execute: jest.fn(async () => ({ rows: [] })) };
    let startTransaction!: () => void;
    const go = new Promise<void>((resolve) => {
      startTransaction = resolve;
    });
    inner.transaction = jest.fn(async (fn: (tx: typeof innerTx) => Promise<void>) => {
      await go;
      await fn(innerTx);
    });
    const held = (await getDatabase(makeProvider(), makeOpen().mockResolvedValue(db))).connection;

    let callbackError: unknown;
    const running = held.transaction(async (tx) => {
      try {
        await tx.execute('UPDATE t SET x = 1');
      } catch (error) {
        callbackError = error;
      }
    });
    markDatabaseWiped();
    startTransaction();
    await running;

    expect(callbackError).toBeInstanceOf(DatabaseWipedError);
    expect(innerTx.execute).not.toHaveBeenCalled();
  });

  it('waitForPendingOpen waits for a running open to settle, and ignores its failure', async () => {
    let failOpen!: (error: Error) => void;
    const open = makeOpen(() => new Promise<Database>((_, reject) => (failOpen = reject)));
    const first = getDatabase(makeProvider(), open);
    const firstSettled = first.catch(() => undefined);
    await settle();

    markDatabaseWiped();
    let waited = false;
    const waiter = waitForPendingOpen().then(() => {
      waited = true;
    });
    await settle();
    expect(waited).toBe(false);

    failOpen(new Error('open failed'));
    await expect(waiter).resolves.toBeUndefined();
    await firstSettled;
    expect(waited).toBe(true);
  });

  it('waitForPendingOpen resolves at once when no open is running', async () => {
    await expect(waitForPendingOpen()).resolves.toBeUndefined();
    const db = makeDatabase();
    await getDatabase(makeProvider(), makeOpen().mockResolvedValue(db));
    await expect(waitForPendingOpen()).resolves.toBeUndefined();
  });

  it('a wipe does not persist: after a fresh module load (a restart) the database is usable again', async () => {
    markDatabaseWiped();
    expect(isDatabaseWiped()).toBe(true);

    // A fresh module graph, as after a restart. The flag lives in module state, so it is gone.
    let restarted!: typeof import('@/db/connection');
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      restarted = require('@/db/connection') as typeof import('@/db/connection');
    });
    expect(restarted.isDatabaseWiped()).toBe(false);
    const db = makeDatabase();
    await expect(restarted.getDatabase(makeProvider(), makeOpen().mockResolvedValue(db))).resolves.toMatchObject({
      schemaVersion: 1,
    });
  });
});
