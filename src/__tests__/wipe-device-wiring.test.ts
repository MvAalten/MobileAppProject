/**
 * The real wipe wiring (`src/wipe/device.ts`): the default wipe must block the database through
 * the real `markDatabaseWiped`, and must wait for a running open through the real pending-open
 * wait. Device modules are replaced, so nothing touches a real file or the Keystore.
 */
import type * as Connection from '@/db/connection';
import type * as Device from '@/wipe/device';
import type * as Native from '@/db/native';

jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  BACKUP_FOLDER_NAME: 'db-backups',
  openNativeConnection: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
  databaseFileExists: jest.fn(),
  databaseFiles: {},
  deleteSecret: jest.fn(async () => undefined),
  removeDatabaseFiles: jest.fn(),
}));
jest.mock('@/platform', () => ({
  files: { deleteAllTempFiles: jest.fn(async () => undefined) },
}));
jest.mock('@/backup/native', () => ({
  listTempFiles: jest.fn(() => []),
  deleteTempFile: jest.fn(),
}));
jest.mock('@/lock', () => ({
  defaultAppLock: {
    getStatus: jest.fn(async () => ({ enabled: true })),
    checkPin: jest.fn(async () => ({ ok: true })),
  },
}));

type NativeMocks = typeof Native & {
  openNativeConnection: jest.Mock;
  removeDatabaseFiles: jest.Mock;
  deleteSecret: jest.Mock;
  readSecret: jest.Mock;
};

/**
 * A fresh module graph, as after a restart: `defaultWipe` (one instance per process) and the
 * database's wiped flag start clean in each test. Everything it loads shares one set of mocks.
 */
function loadApp(): { connection: typeof Connection; wipe: typeof Device.defaultWipe; native: NativeMocks } {
  let loaded!: { connection: typeof Connection; wipe: typeof Device.defaultWipe; native: NativeMocks };
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const connection = require('@/db/connection') as typeof Connection;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const device = require('@/wipe/device') as typeof Device;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const native = require('@/db/native') as NativeMocks;
    loaded = { connection, wipe: device.defaultWipe, native };
  });
  return loaded;
}

describe('the default wipe (device.ts)', () => {
  it('blocks the database through the real markWiped when it succeeds', async () => {
    const { connection, wipe, native } = loadApp();
    native.readSecret.mockResolvedValue('ab'.repeat(32));
    await expect(wipe.wipeAllData({ pin: '1234', phrase: 'DELETE' })).resolves.toEqual({ status: 'wiped' });
    expect(connection.isDatabaseWiped()).toBe(true);
    await expect(connection.getDatabase()).rejects.toBeInstanceOf(connection.DatabaseWipedError);
  });

  it('waits for a running open (through the real pending-open wait) before it removes the files', async () => {
    const { connection, wipe, native } = loadApp();
    native.readSecret.mockResolvedValue('ab'.repeat(32));
    let releaseFirstExecute!: () => void;
    const firstExecute = new Promise<void>((resolve) => {
      releaseFirstExecute = resolve;
    });
    const execute = jest.fn(async () => {
      await firstExecute;
      return { rows: [] };
    });
    native.openNativeConnection.mockReturnValue({ execute, transaction: jest.fn(), close: jest.fn() });

    const opening = connection.getDatabase().catch((error: unknown) => error);
    await new Promise((resolve) => setImmediate(resolve));
    expect(execute).toHaveBeenCalledTimes(1);

    const run = wipe.wipeAllData({ pin: '1234', phrase: 'DELETE' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(native.removeDatabaseFiles).not.toHaveBeenCalled();

    releaseFirstExecute();
    await expect(run).resolves.toEqual({ status: 'wiped' });
    expect(native.removeDatabaseFiles).toHaveBeenCalledTimes(1);
    expect(native.deleteSecret).toHaveBeenCalledTimes(1);
    // The open failed on its first check (no cipher_version), so it could not recreate the file.
    expect(await opening).toBeInstanceOf(Error);
  });
});
