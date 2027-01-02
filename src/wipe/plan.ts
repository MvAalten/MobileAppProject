/**
 * The full wipe ("Delete all data"): what it removes, in the order it removes it. Device-free,
 * so the plan can be shown and tested without a phone. The runner (`wipe.ts`) does the steps;
 * the device calls are wired in `device.ts`.
 *
 * Order matters. Files first, then the key: a crash in the middle leaves the files encrypted
 * with a key that is still there (the wipe can be run again), never readable files without a
 * key. A key with no files is harmless.
 */

/** The text the user types to confirm. Exact and case sensitive: no trimming. */
export const WIPE_PHRASE = 'DELETE';

export type WipeStepId = 'files' | 'key';

export type WipePlanStep = {
  id: WipeStepId;
  /** One line per thing that is removed, for the warning on the screen. */
  targets: readonly string[];
};

/**
 * The names the plan refers to. `device.ts` passes the real names (`DATABASE_NAME`,
 * `KEY_ITEM_NAME`, the backup folder); tests pass their own.
 */
export type WipeNames = {
  databaseName: string;
  backupFolderName: string;
  keyItemName: string;
  snapshotPrefix: string;
};

/** The two steps, in run order. */
export function wipePlan(names: WipeNames): readonly WipePlanStep[] {
  return [
    {
      id: 'files',
      targets: [
        `${names.databaseName} (the database), with its -wal, -shm and -journal files`,
        `${names.backupFolderName}/ (copies made before each database upgrade)`,
        `cache/tmp/ (temporary files)`,
        `${names.snapshotPrefix}* (unfinished backup copies)`,
      ],
    },
    {
      id: 'key',
      targets: [`${names.keyItemName} (the database key in the secure store)`],
    },
  ];
}

/** True only for the exact phrase. */
export function phraseMatches(typed: string): boolean {
  return typed === WIPE_PHRASE;
}
