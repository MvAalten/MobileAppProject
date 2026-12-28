import { openDatabase, type Database } from './database';
import { defaultKeyProvider, type KeyProvider } from './key-provider';

let shared: Promise<Database> | null = null;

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
 */
export function getDatabase(
  provider: KeyProvider = defaultKeyProvider,
  open: typeof openDatabase = openDatabase,
): Promise<Database> {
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
 * Tests only: forget the shared connection, as if the app had restarted. The old one is
 * kept reachable, never released (see `native.ts` for why an op-sqlite object must not be
 * garbage collected). Not exported from `@/db`.
 */
const forgotten: Promise<Database>[] = [];
export function forgetDatabaseForTests(): void {
  if (shared) forgotten.push(shared);
  shared = null;
}
