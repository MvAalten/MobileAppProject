import { openDatabase, type Database } from './database';
import { defaultKeyProvider, type KeyProvider } from './key-provider';

let shared: Promise<Database> | null = null;

/**
 * Set by `markDatabaseWiped` after a full wipe has removed the files and the key. From then on
 * this process never opens or uses the database again: opening would recreate an empty
 * `fitness.db`, and the old connection points at a file that was already unlinked.
 */
let wiped = false;

/** Thrown by `getDatabase` after a full wipe, until the app restarts. */
export class DatabaseWipedError extends Error {
  constructor() {
    super('The data was deleted. Close the app completely and open it again before using the database.');
    this.name = 'DatabaseWipedError';
  }
}

/**
 * The app's one database connection. The first call gets the key from `provider` and opens
 * `fitness.db` with `open` (which runs every check in `openDatabase`); every later call,
 * and every call made while that open is still running, gets the same promise. The
 * connection is never closed during the app's run: a closed op-sqlite connection can crash
 * the app later (see `native.ts`), and one connection is all the app needs.
 *
 * If getting the key or opening fails, the promise rejects for every caller that shares it,
 * and the next call tries again from the start (the failed connection was already closed by
 * `openDatabase`). The arguments only matter for the call that starts an open.
 *
 * After `markDatabaseWiped`, every call rejects with `DatabaseWipedError` and nothing is opened.
 */
export function getDatabase(
  provider: KeyProvider = defaultKeyProvider,
  open: typeof openDatabase = openDatabase,
): Promise<Database> {
  if (wiped) return Promise.reject(new DatabaseWipedError());
  if (!shared) {
    const attempt = (async () => open(await provider.getKey()))();
    shared = attempt;
    attempt.catch(() => {
      if (shared === attempt) shared = null;
    });
  }
  return shared;
}

/**
 * Called by the full wipe once the files and the key are both gone. Drops the shared connection
 * so nothing can reuse it, and blocks every later `getDatabase` in this process. The connection
 * is not closed: it stays reachable, as in `forgetDatabaseForTests` (see `native.ts`). Nothing
 * here deletes or creates a file. Cleared only by a restart (or `forgetDatabaseForTests`).
 */
export function markDatabaseWiped(): void {
  if (shared) forgotten.push(shared);
  shared = null;
  wiped = true;
}

/** True after `markDatabaseWiped` in this process. */
export function isDatabaseWiped(): boolean {
  return wiped;
}

/**
 * Tests only: forget the shared connection, as if the app had restarted. The old one is
 * kept reachable, never released (see `native.ts` for why an op-sqlite object must not be
 * garbage collected). Not exported from `@/db`.
 */
const forgotten: Promise<Database>[] = [];
export function forgetDatabaseForTests(): void {
  if (shared) forgotten.push(shared);
  shared = null;
  wiped = false;
}
