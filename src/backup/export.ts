/**
 * Settings → "Export backup": pick a folder, copy the database, derive the key, encrypt and
 * write one file. Device access comes in through `ExportDeps`; `deviceExportDeps` wires up
 * the real app (shared database connection and `native.ts`).
 */
import { getDatabase } from '@/db';

import { encryptBackup, type BackupCrypto } from './crypto';
import { BackupFormatError, type KdfParams } from './format';
import {
  appVersion,
  deleteTempFile,
  deviceCrypto,
  listTempFiles,
  pickFolder,
  readTempFile,
  tempDirectoryPath,
  type PickedFolder,
} from './native';
import { passphraseProblem } from './passphrase';
import { snapshotDatabase, type Snapshot, type SnapshotDeps } from './snapshot';

export type ExportStage = 'choosing-folder' | 'copying' | 'deriving-key' | 'encrypting' | 'saving';

export type ExportResult =
  | { status: 'saved'; fileName: string; folderName: string; bytes: number; kdfMilliseconds: number }
  | { status: 'cancelled' };

export type ExportDeps = {
  pickFolder(): Promise<PickedFolder | null>;
  snapshot(): Promise<Snapshot>;
  crypto: BackupCrypto;
  appVersion(): string;
  now(): number;
  kdf?: KdfParams;
};

/** File extension of a backup. */
export const BACKUP_EXTENSION = 'fbak';

/** `fitness-backup-20261228-153000.fbak`, in local time. */
export function backupFileName(time: number): string {
  const d = new Date(time);
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;
  const clock = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  return `fitness-backup-${date}-${clock}.${BACKUP_EXTENSION}`;
}

let running = false;

/**
 * Run one export. Resolves `cancelled` if the user backs out of the folder picker (nothing is
 * written). Throws on any other failure; the database is never changed and the only file
 * written is the finished backup. One export at a time.
 */
export async function exportBackup(
  passphrase: string,
  confirmation: string,
  onStage: (stage: ExportStage) => void,
  deps: ExportDeps = deviceExportDeps,
): Promise<ExportResult> {
  const problem = passphraseProblem(passphrase, confirmation);
  if (problem) throw new BackupFormatError('invalid-input', problem);
  if (running) throw new Error('An export is already running.');
  running = true;
  try {
    onStage('choosing-folder');
    const folder = await deps.pickFolder();
    if (!folder) return { status: 'cancelled' };

    onStage('copying');
    const snapshot = await deps.snapshot();

    const createdAt = deps.now();
    let kdfMilliseconds = 0;
    onStage('deriving-key');
    const file = await encryptBackup(deps.crypto, snapshot.payload, passphrase, {
      schemaVersion: snapshot.schemaVersion,
      appVersion: deps.appVersion(),
      createdAt,
      kdf: deps.kdf,
      onKdfDone: (ms) => {
        kdfMilliseconds = ms;
        onStage('encrypting');
      },
    });
    snapshot.payload.fill(0);

    onStage('saving');
    const saved = await folder.writeNewFile(backupFileName(createdAt), file);
    return {
      status: 'saved',
      fileName: saved.name,
      folderName: folder.name,
      bytes: file.length,
      kdfMilliseconds,
    };
  } finally {
    running = false;
  }
}

const snapshotDeps: SnapshotDeps = {
  connection: async () => (await getDatabase()).connection,
  randomBytes: (count) => deviceCrypto.randomBytes(count),
  tempDirectoryPath,
  listTempFiles,
  readTempFile,
  deleteTempFile,
};

export const deviceExportDeps: ExportDeps = {
  pickFolder,
  snapshot: () => snapshotDatabase(snapshotDeps),
  crypto: deviceCrypto,
  appVersion,
  now: () => Date.now(),
};
