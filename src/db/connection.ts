import { openDatabase, type Database } from './database';
import { defaultKeyProvider, type KeyProvider } from './key-provider';
import type { NativeConnection, NativeTransaction } from './native';

let shared: Promise<Database> | null = null;

/** The open attempt that is still running, if any. Kept after `markDatabaseWiped`, for the wipe to await. */
let opening: Promise<Database> | null = null;

/**
 * Set by `markDatabaseWiped` when a full wipe passes its gates, before any file is removed. From then on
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

/** Throws `DatabaseWipedError` once a wipe has blocked the database in this process. */
function assertNotWiped(): void {
  if (wiped) throw new DatabaseWipedError();
}

/**
 * Wraps the open connection so that every SQL call checks the wiped flag before it reaches
 * the native layer. Applied once, in `getDatabase`, before any caller can hold the connection,
 * so a connection obtained before a wipe hits the same check on its next call. Transaction
 * callbacks are guarded too. `close` is passed through (the app never calls it; see `native.ts`).
 */
function guardConnection(inner: NativeConnection): NativeConnection {
  return {
    execute: async (sql, params) => {
      assertNotWiped();
      return inner.execute(sql, params);
    },
    transaction: async (fn) => {
      assertNotWiped();
      return inner.transaction((tx: NativeTransaction) =>
        fn({
          execute: async (sql, params) => {
            assertNotWiped();
            return tx.execute(sql, params);
          },
        }),
      );
    },
    close: () => inner.close(),
  };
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
 * The connection in the result is guarded: its `execute` and `transaction` reject with
 * `DatabaseWipedError` once the database is wiped, even if the caller got it earlier.
 */
export function getDatabase(
  provider: KeyProvider = defaultKeyProvider,
  open: typeof openDatabase = openDatabase,
): Promise<Database> {
  if (wiped) return Promise.reject(new DatabaseWipedError());
  if (!shared) {
    const attempt = (async () => {
      const db = await open(await provider.getKey());
      db.connection = guardConnection(db.connection);
      return db;
    })();
    shared = attempt;
    opening = attempt;
    const finished = () => {
      if (opening === attempt) opening = null;
    };
    attempt.then(finished, finished);
    attempt.catch(() => {
      if (shared === attempt) shared = null;
    });
  }
  return shared;
}

/**
 * Resolves when the open attempt that is running now (if any) has settled, success or failure.
 * The error is ignored: the wipe only needs the open to stop touching the files. Resolves at once
 * when no open is running. Used by the wipe before it removes any file.
 */
export async function waitForPendingOpen(): Promise<void> {
  const attempt = opening;
  if (!attempt) return;
  await attempt.then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Called by the full wipe once every gate has passed, before any file is removed. Drops the
 * shared connection so nothing can reuse it, blocks every later `getDatabase` in this process, and
 * makes every call on a connection already handed out reject with `DatabaseWipedError`. The
 * connection is not closed: it stays reachable, as in `forgetDatabaseForTests` (see `native.ts`).
 * Nothing here deletes or creates a file. Cleared only by a restart (or `forgetDatabaseForTests`).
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
  opening = null;
  wiped = false;
}
