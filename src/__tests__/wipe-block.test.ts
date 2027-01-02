/**
 * The wipe's real database side: the real `connection.ts` with the real `markWiped` and the real
 * pending-open wait, driven by the real runner in `wipe.ts`. Only the device (`@/db/native`) is
 * replaced. Nothing here touches a file.
 */
import { DatabaseWipedError, forgetDatabaseForTests, getDatabase, markDatabaseWiped, waitForPendingOpen } from '@/db/connection';
import type { Database } from '@/db/database';
import { createWipe, type WipeDeps } from '@/wipe/wipe';

jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
  databaseFileExists: jest.fn(),
}));

function makeDatabase() {
  const connection = {
    execute: jest.fn(async () => ({ rows: [] })),
    transaction: jest.fn(async () => undefined),
    close: jest.fn(),
  };
  return { db: { connection, cipherVersion: '4', schemaVersion: 1 } as unknown as Database, connection };
}

const provider = { getKey: async () => 'k'.repeat(64) };
const RIGHT = { pin: '1234', phrase: 'DELETE' };

/** Fakes for the steps the runner calls, plus the real markWiped and waitForPendingOpen. */
function runnerWith(overrides: Partial<WipeDeps>): WipeDeps {
  return {
    lockEnabled: async () => true,
    checkPin: async () => ({ ok: true as const }),
    awaitPendingOpen: waitForPendingOpen,
    removeFiles: async () => undefined,
    removeKey: async () => undefined,
    markWiped: markDatabaseWiped,
    ...overrides,
  };
}

beforeEach(() => {
  forgetDatabaseForTests();
});

afterAll(() => {
  forgetDatabaseForTests();
});

describe('a wipe against the real connection', () => {
  it('after the file step starts, an existing connection rejects execute and transaction, and never reaches the native layer', async () => {
    const { db, connection } = makeDatabase();
    const held = (await getDatabase(provider, async () => db)).connection;
    await held.execute('SELECT 1');
    expect(connection.execute).toHaveBeenCalledTimes(1);

    let during: { execute?: unknown; transaction?: unknown } = {};
    const wipe = createWipe(
      runnerWith({
        removeFiles: async () => {
          // The file step has started: the database must already be blocked.
          await expect(held.execute('SELECT 2')).rejects.toBeInstanceOf(DatabaseWipedError);
          await expect(held.transaction(async () => undefined)).rejects.toBeInstanceOf(DatabaseWipedError);
          during = { execute: 'rejected', transaction: 'rejected' };
          throw new Error('disk error');
        },
      }),
    );

    const result = await wipe.wipeAllData(RIGHT);
    expect(result).toMatchObject({ status: 'failed', step: 'files' });
    expect(during).toEqual({ execute: 'rejected', transaction: 'rejected' });
    // The native connection was called once (before the wipe) and never after it.
    expect(connection.execute).toHaveBeenCalledTimes(1);
    expect(connection.transaction).not.toHaveBeenCalled();
    expect(connection.close).not.toHaveBeenCalled();
  });

  it('a new getDatabase after the file step fails with DatabaseWipedError too', async () => {
    const wipe = createWipe(
      runnerWith({
        removeFiles: async () => {
          throw new Error('disk error');
        },
      }),
    );
    await wipe.wipeAllData(RIGHT);
    await expect(getDatabase(provider, async () => makeDatabase().db)).rejects.toBeInstanceOf(DatabaseWipedError);
  });

  it('removes the files only after an open that was running at the start of the wipe has settled', async () => {
    let finishOpen!: (value: Database) => void;
    const openResult = new Promise<Database>((resolve) => {
      finishOpen = resolve;
    });
    const started = getDatabase(provider, () => openResult);
    const startedSettled = started.catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve));

    const order: string[] = [];
    const wipe = createWipe(
      runnerWith({
        removeFiles: async () => {
          order.push('removeFiles');
        },
        removeKey: async () => {
          order.push('removeKey');
        },
      }),
    );
    const run = wipe.wipeAllData(RIGHT);
    await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual([]);

    finishOpen(makeDatabase().db);
    await expect(run).resolves.toEqual({ status: 'wiped' });
    await startedSettled;
    expect(order).toEqual(['removeFiles', 'removeKey']);
  });
});
