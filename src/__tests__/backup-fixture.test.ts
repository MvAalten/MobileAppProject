/**
 * Cross-checks between the app's backup code and the outside world, on the backup that the
 * release build exported on the Android emulator (scripts/fixtures/backup-v1-emulator.fbak):
 * - the app's reader (`decryptBackup` on Node crypto) opens the phone's file;
 * - a file written by the app's writer passes the independent reader, scripts/inspect-backup.js.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { decryptBackup, encryptBackup } from '@/backup/crypto';
import { DEFAULT_KDF_PARAMS } from '@/backup/format';

import { FAST_KDF, nodeBackupCrypto } from './helpers/node-backup-crypto';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { inspectBackup } = require('../../scripts/inspect-backup') as {
  inspectBackup(file: Buffer, passphrase: string): {
    schemaVersion: number;
    appVersion: string;
    kdf: { memoryKiB: number; iterations: number; parallelism: number };
    database: { tables: { name: string; rows: number }[] };
  };
};

const FIXTURE = new Uint8Array(
  fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'fixtures', 'backup-v1-emulator.fbak')),
);
const PASSPHRASE = 'emulator test passphrase 2026';

describe('backup made on the emulator', () => {
  it('is opened by the app reader, with the default KDF settings', async () => {
    const { header, payload } = await decryptBackup(nodeBackupCrypto, FIXTURE, PASSPHRASE);
    expect(header.kdf).toEqual(DEFAULT_KDF_PARAMS);
    expect(header.appVersion).toBe('1.0.0');
    expect(header.schemaVersion).toBe(0);
    // Inner key, then whole 4096-byte SQLCipher pages.
    expect((payload.length - 32) % 4096).toBe(0);
  });

  it('is refused with a wrong passphrase', async () => {
    await expect(decryptBackup(nodeBackupCrypto, FIXTURE, 'emulator test passphrase 2027')).rejects.toMatchObject({
      code: 'wrong-passphrase',
    });
  });

  it('re-sealed by the app writer, passes scripts/inspect-backup.js', async () => {
    const { payload } = await decryptBackup(nodeBackupCrypto, FIXTURE, PASSPHRASE);
    const file = await encryptBackup(nodeBackupCrypto, payload, 'another passphrase 1234', {
      schemaVersion: 0,
      appVersion: '9.9.9',
      kdf: FAST_KDF,
    });
    const summary = inspectBackup(Buffer.from(file), 'another passphrase 1234');
    expect(summary.appVersion).toBe('9.9.9');
    expect(summary.kdf).toMatchObject(FAST_KDF);
    expect(summary.database.tables).toEqual([{ name: 'export_test', rows: 200 }]);
  });
});
