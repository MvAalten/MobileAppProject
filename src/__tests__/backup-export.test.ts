import { decryptBackup } from '@/backup/crypto';
import { backupFileName, exportBackup, type ExportDeps, type ExportStage } from '@/backup/export';
import { BackupFormatError } from '@/backup/format';
import {
  deleteLeftoverSnapshots,
  snapshotDatabase,
  snapshotFileNames,
  SNAPSHOT_ALIAS,
  type SnapshotDeps,
} from '@/backup/snapshot';

import { FAST_KDF, nodeBackupCrypto } from './helpers/node-backup-crypto';

// export.ts imports the device modules; none of them may run in Jest.
jest.mock('@/backup/native', () => ({
  isBackupAvailable: true,
  deviceCrypto: {},
  appVersion: jest.fn(() => 'test'),
  tempDirectoryPath: jest.fn(),
  listTempFiles: jest.fn(),
  readTempFile: jest.fn(),
  deleteTempFile: jest.fn(),
  pickFolder: jest.fn(),
}));
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true }));

const PASSPHRASE = 'correct horse battery staple';
/** A fake encrypted database file: two pages, not starting with the SQLite header. */
const DB_FILE = new Uint8Array(8192).map((_, i) => (i * 13 + 1) & 0xff);

/** In-memory cache folder plus a fake connection that records SQL. */
function fakeDevice(options: { failExport?: boolean; userVersion?: unknown; file?: Uint8Array } = {}) {
  const files = new Map<string, Uint8Array>();
  const sql: { sql: string; params?: unknown[] }[] = [];
  let attachedPath: string | null = null;
  const connection = {
    execute: jest.fn(async (statement: string, params?: (string | number | null)[]) => {
      sql.push({ sql: statement, params });
      if (statement === 'PRAGMA main.user_version') {
        return { rows: [{ user_version: 'userVersion' in options ? options.userVersion : 4 }] };
      }
      if (statement.startsWith('ATTACH')) {
        attachedPath = String(params?.[0]);
        const name = attachedPath.split('/').pop()!;
        files.set(name, new Uint8Array(0));
        files.set(`${name}-journal`, new Uint8Array(1));
      }
      if (statement.startsWith('SELECT sqlcipher_export')) {
        if (options.failExport) throw new Error('disk full');
        const name = attachedPath!.split('/').pop()!;
        files.set(name, options.file ?? DB_FILE);
      }
      return { rows: [] };
    }),
  };
  const deps: SnapshotDeps = {
    connection: jest.fn(async () => connection),
    randomBytes: jest.fn(async (count: number) => new Uint8Array(count).fill(0xab)),
    tempDirectoryPath: () => '/data/user/0/app/cache',
    listTempFiles: () => [...files.keys()],
    readTempFile: jest.fn(async (name: string) => {
      const file = files.get(name);
      if (!file) throw new Error(`no such file ${name}`);
      return file.slice();
    }),
    deleteTempFile: jest.fn((name: string) => {
      files.delete(name);
    }),
  };
  return { deps, files, sql, connection };
}

describe('snapshotDatabase', () => {
  it('copies through ATTACH + sqlcipher_export on the given connection, with a random raw key', async () => {
    const { deps, sql, files } = fakeDevice();
    const { payload, schemaVersion } = await snapshotDatabase(deps);

    expect(schemaVersion).toBe(4);
    const statements = sql.map((s) => s.sql);
    expect(statements).toEqual([
      'PRAGMA main.user_version',
      `ATTACH DATABASE ? AS ${SNAPSHOT_ALIAS} KEY ?`,
      `SELECT sqlcipher_export('${SNAPSHOT_ALIAS}')`,
      `PRAGMA ${SNAPSHOT_ALIAS}.user_version = 4`,
      `DETACH DATABASE ${SNAPSHOT_ALIAS}`,
    ]);
    const [path, key] = sql[1].params as string[];
    expect(path).toMatch(/^\/data\/user\/0\/app\/cache\/backup-export-(ab){8}\.db$/);
    expect(key).toBe(`x'${'ab'.repeat(32)}'`);
    expect(payload.subarray(0, 32)).toEqual(new Uint8Array(32).fill(0xab));
    expect(payload.subarray(32)).toEqual(DB_FILE);
    // The temp database and its journal are gone.
    expect(files.size).toBe(0);
  });

  it('deletes the temp files and detaches when the copy fails', async () => {
    const { deps, sql, files } = fakeDevice({ failExport: true });
    await expect(snapshotDatabase(deps)).rejects.toThrow('disk full');
    expect(sql.at(-1)?.sql).toBe(`DETACH DATABASE ${SNAPSHOT_ALIAS}`);
    expect(files.size).toBe(0);
  });

  it('deletes every journal name SQLite may use', async () => {
    const { deps } = fakeDevice();
    await snapshotDatabase(deps);
    const deleted = (deps.deleteTempFile as jest.Mock).mock.calls.map(([name]) => name);
    const name = deleted.find((n: string) => n.endsWith('.db'))!;
    expect(deleted).toEqual(expect.arrayContaining(snapshotFileNames(name)));
    expect(snapshotFileNames('a.db')).toEqual(['a.db', 'a.db-journal', 'a.db-wal', 'a.db-shm']);
  });

  it('refuses a copy that looks like plaintext SQLite, and still deletes it', async () => {
    const plain = new Uint8Array(4096);
    plain.set(new TextEncoder().encode('SQLite format 3\u0000'));
    const { deps, files } = fakeDevice({ file: plain });
    await expect(snapshotDatabase(deps)).rejects.toThrow(/not encrypted/);
    expect(files.size).toBe(0);
  });

  it('refuses a copy that is not a whole number of pages', async () => {
    const { deps, files } = fakeDevice({ file: new Uint8Array(100).fill(1) });
    await expect(snapshotDatabase(deps)).rejects.toThrow(/unexpected size/);
    expect(files.size).toBe(0);
  });

  it.each([null, -1, 'x', 1.5])('refuses a schema version of %p before attaching', async (value) => {
    const { deps, sql } = fakeDevice({ userVersion: value });
    await expect(snapshotDatabase(deps)).rejects.toThrow(/schema version/);
    expect(sql.some((s) => s.sql.startsWith('ATTACH'))).toBe(false);
  });

  it('removes leftovers of an earlier, interrupted export but nothing else', async () => {
    const { deps, files } = fakeDevice();
    files.set('backup-export-0011.db', new Uint8Array(1));
    files.set('backup-export-0011.db-journal', new Uint8Array(1));
    files.set('photo.jpg', new Uint8Array(1));
    expect(deleteLeftoverSnapshots(deps).sort()).toEqual([
      'backup-export-0011.db',
      'backup-export-0011.db-journal',
    ]);
    expect([...files.keys()]).toEqual(['photo.jpg']);
  });
});

function exportDeps(overrides: Partial<ExportDeps> = {}) {
  const written: { name: string; bytes: Uint8Array }[] = [];
  const { deps: snapshotDeps } = fakeDevice();
  const deps: ExportDeps = {
    pickFolder: jest.fn(async () => ({
      name: 'Download',
      writeNewFile: async (name: string, bytes: Uint8Array) => {
        written.push({ name, bytes });
        return { name, uri: `content://x/${name}` };
      },
    })),
    snapshot: jest.fn(() => snapshotDatabase(snapshotDeps)),
    crypto: nodeBackupCrypto,
    appVersion: () => '1.0.0',
    now: () => new Date(2026, 11, 28, 15, 4, 5).getTime(),
    kdf: FAST_KDF,
    ...overrides,
  };
  return { deps, written };
}

describe('exportBackup', () => {
  it('writes one decryptable file and reports the stages in order', async () => {
    const { deps, written } = exportDeps();
    const stages: ExportStage[] = [];
    const result = await exportBackup(PASSPHRASE, PASSPHRASE, (s) => stages.push(s), deps);

    expect(stages).toEqual(['choosing-folder', 'copying', 'deriving-key', 'encrypting', 'saving']);
    expect(written).toHaveLength(1);
    expect(written[0].name).toBe('fitness-backup-20261228-150405.fbak');
    expect(result).toEqual({
      status: 'saved',
      fileName: 'fitness-backup-20261228-150405.fbak',
      folderName: 'Download',
      bytes: written[0].bytes.length,
      kdfMilliseconds: expect.any(Number),
    });
    const { header, payload } = await decryptBackup(nodeBackupCrypto, written[0].bytes, PASSPHRASE);
    expect(header.schemaVersion).toBe(4);
    expect(header.appVersion).toBe('1.0.0');
    expect(header.createdAt).toBe(new Date(2026, 11, 28, 15, 4, 5).getTime());
    expect(payload.subarray(32)).toEqual(DB_FILE);
  });

  it('does nothing else when the folder picker is cancelled', async () => {
    const { deps, written } = exportDeps({ pickFolder: jest.fn(async () => null) });
    const result = await exportBackup(PASSPHRASE, PASSPHRASE, () => {}, deps);
    expect(result).toEqual({ status: 'cancelled' });
    expect(deps.snapshot).not.toHaveBeenCalled();
    expect(written).toHaveLength(0);
  });

  it('refuses a short or mismatched passphrase before opening the picker', async () => {
    const { deps } = exportDeps();
    await expect(exportBackup('short', 'short', () => {}, deps)).rejects.toThrow(BackupFormatError);
    await expect(exportBackup(PASSPHRASE, `${PASSPHRASE}!`, () => {}, deps)).rejects.toThrow(/do not match/);
    expect(deps.pickFolder).not.toHaveBeenCalled();
  });

  it('passes a write error on and allows a new export afterwards', async () => {
    const { deps } = exportDeps({
      pickFolder: async () => ({
        name: 'Drive',
        writeNewFile: async () => {
          throw new Error('No space left');
        },
      }),
    });
    await expect(exportBackup(PASSPHRASE, PASSPHRASE, () => {}, deps)).rejects.toThrow('No space left');
    const ok = exportDeps();
    await expect(exportBackup(PASSPHRASE, PASSPHRASE, () => {}, ok.deps)).resolves.toMatchObject({ status: 'saved' });
  });

  it('runs one export at a time', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps } = exportDeps();
    const slow = { ...deps, pickFolder: async () => (await gate, deps.pickFolder()) };
    const first = exportBackup(PASSPHRASE, PASSPHRASE, () => {}, slow);
    await expect(exportBackup(PASSPHRASE, PASSPHRASE, () => {}, deps)).rejects.toThrow(/already running/);
    release();
    await expect(first).resolves.toMatchObject({ status: 'saved' });
  });

  it('names files by local date and time', () => {
    expect(backupFileName(new Date(2027, 0, 2, 3, 4, 5).getTime())).toBe('fitness-backup-20270102-030405.fbak');
  });
});
