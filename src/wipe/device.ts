/**
 * The real wipe: wires `wipe.ts` to the app's database files, the temp folders, the secure
 * store and the app lock. Device calls go through `@/db` (the database boundary in
 * `src/db/native.ts`), `@/platform` (files) and `@/backup/native` (the cache folder); this file
 * imports no device module itself.
 */
import { files } from '@/platform';
import {
  DATABASE_NAME,
  deleteSecret,
  KEY_ITEM_NAME,
  markDatabaseWiped,
  removeDatabaseFiles,
  waitForPendingOpen,
} from '@/db';
import { BACKUP_FOLDER_NAME } from '@/db/native';
import { deleteTempFile, listTempFiles } from '@/backup/native';
import { SNAPSHOT_FILE_PREFIX } from '@/backup/snapshot';
import { defaultAppLock } from '@/lock';

import { createWipe } from './wipe';
import { wipePlan, type WipeNames } from './plan';

/** The names the plan (and the warning on screen) refer to. */
export const WIPE_NAMES: WipeNames = {
  databaseName: DATABASE_NAME,
  backupFolderName: BACKUP_FOLDER_NAME,
  keyItemName: KEY_ITEM_NAME,
  snapshotPrefix: SNAPSHOT_FILE_PREFIX,
};

export const WIPE_PLAN = wipePlan(WIPE_NAMES);

async function removeFiles(): Promise<void> {
  // The database and its backups first: this is the data itself.
  removeDatabaseFiles(DATABASE_NAME);
  // Then the temp folder and any unfinished backup copies left in the cache folder.
  await files.deleteAllTempFiles();
  for (const name of listTempFiles()) {
    if (name.startsWith(SNAPSHOT_FILE_PREFIX)) deleteTempFile(name);
  }
}

/** The app's wipe, for the Settings screen. One instance, so single-flight holds app-wide. */
export const defaultWipe = createWipe({
  lockEnabled: async () => (await defaultAppLock.getStatus()).enabled,
  checkPin: (pin) => defaultAppLock.checkPin(pin),
  awaitPendingOpen: waitForPendingOpen,
  removeFiles,
  removeKey: () => deleteSecret(KEY_ITEM_NAME),
  markWiped: markDatabaseWiped,
});
