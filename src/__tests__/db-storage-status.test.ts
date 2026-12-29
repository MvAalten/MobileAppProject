import { DatabaseOpenError, type Database, type openDatabase } from '@/db/database';
import type { KeyProvider } from '@/db/key-provider';
import { formatStorageStatus, type StorageStatus } from '@/db/storage-status';

jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
}));

const KEY = 'ab12'.repeat(16);
const provider: KeyProvider = { getKey: async () => KEY };

function fakeDb(version = '4.21.0 community') {
  const close = jest.fn();
  const db: Database = {
    connection: { execute: jest.fn(), close },
    cipherVersion: version,
  };
  return { db, close };
}

type OpenFn = typeof openDatabase;

// `inFlight` is module state. If a gated test fails before it settles, a fresh module
// registry stops it leaking into later tests.
let checkStorage: typeof import('@/db/storage-status').checkStorage;
beforeEach(() => {
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  checkStorage = require('@/db/storage-status').checkStorage;
});
afterEach(() => {
  jest.resetModules();
});

describe('checkStorage', () => {
  it('returns encrypted with the cipher version, and closes the database', async () => {
    const { db, close } = fakeDb('4.5.7 community');
    const open = jest.fn(async () => db) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toEqual({
      state: 'encrypted',
      cipherVersion: '4.5.7 community',
    });
    expect(open).toHaveBeenCalledWith(KEY);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('returns unavailable without calling the provider or open when not available', async () => {
    const getKey = jest.fn(async () => KEY);
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage({ getKey }, open, false)).resolves.toEqual({ state: 'unavailable' });
    expect(getKey).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('turns a DatabaseOpenError from open into the error state', async () => {
    const open = jest.fn(async () => {
      throw new DatabaseOpenError('Could not read fitness.db (wrong key, not encrypted, or locked).');
    }) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toEqual({
      state: 'error',
      message: 'Could not read fitness.db (wrong key, not encrypted, or locked).',
    });
  });

  it('turns an error from the provider into the error state, without opening', async () => {
    const failing: KeyProvider = {
      getKey: async () => {
        throw new Error('The dev key provider cannot be used in release builds.');
      },
    };
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    const status = await checkStorage(failing, open, true);
    expect(status).toEqual({
      state: 'error',
      message: 'The dev key provider cannot be used in release builds.',
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('stringifies a non-Error rejection', async () => {
    const failing: KeyProvider = { getKey: () => Promise.reject('plain string') };
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(failing, open, true)).resolves.toEqual({
      state: 'error',
      message: 'plain string',
    });
  });

  it('shares one open between concurrent calls, and a later call opens again', async () => {
    const { db, close } = fakeDb();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const open = jest.fn(async () => {
      await gate;
      return db;
    }) as unknown as jest.MockedFunction<OpenFn>;

    const first = checkStorage(provider, open, true);
    const second = checkStorage(provider, open, true);
    expect(second).toBe(first);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ state: 'encrypted', cipherVersion: '4.21.0 community' });
    expect(b).toBe(a);
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    await checkStorage(provider, open, true);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('does not keep a stale error: after a failure the next call checks again', async () => {
    const { db } = fakeDb();
    const open = jest
      .fn()
      .mockRejectedValueOnce(new Error('first fails'))
      .mockResolvedValueOnce(db) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toMatchObject({ state: 'error' });
    await expect(checkStorage(provider, open, true)).resolves.toMatchObject({ state: 'encrypted' });
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe('formatStorageStatus', () => {
  const cases: [StorageStatus, string][] = [
    [{ state: 'checking' }, 'Storage: checking…'],
    [
      { state: 'encrypted', cipherVersion: '4.21.0 community' },
      'Storage: encrypted (SQLCipher 4.21.0 community)',
    ],
    [{ state: 'unavailable' }, 'Storage: not available on web'],
    [{ state: 'error', message: 'boom' }, 'Storage: error - boom'],
  ];
  it.each(cases)('formats %j', (status, text) => {
    expect(formatStorageStatus(status)).toBe(text);
  });
});
