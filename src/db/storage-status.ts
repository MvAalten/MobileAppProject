import { getDatabase } from './connection';
import { openDatabase } from './database';
import { DatabaseKeyMissingError, defaultKeyProvider, type KeyProvider } from './key-provider';
import { isDatabaseAvailable } from './native';

export type StorageStatus =
  | { state: 'checking' }
  | { state: 'encrypted'; cipherVersion: string }
  | { state: 'unavailable' }
  /** `fitness.db` exists but its key is not in the Keystore. Nothing was changed. */
  | { state: 'key-missing' }
  | { state: 'error'; message: string };

let inFlight: Promise<StorageStatus> | null = null;

/**
 * Get the app's shared database connection (`getDatabase`, opened with the provider's key on
 * the first call) and report its SQLCipher version. The connection stays open. Concurrent
 * calls share one check. After a failure the next call tries to open again.
 * On web there is no database and the result is `unavailable`.
 */
export function checkStorage(
  provider: KeyProvider = defaultKeyProvider,
  open: typeof openDatabase = openDatabase,
  available: boolean = isDatabaseAvailable,
): Promise<StorageStatus> {
  if (!available) return Promise.resolve({ state: 'unavailable' });
  if (inFlight) return inFlight;

  inFlight = (async (): Promise<StorageStatus> => {
    try {
      const db = await getDatabase(provider, open);
      return { state: 'encrypted', cipherVersion: db.cipherVersion };
    } catch (error) {
      if (error instanceof DatabaseKeyMissingError) return { state: 'key-missing' };
      return { state: 'error', message: error instanceof Error ? error.message : String(error) };
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function formatStorageStatus(status: StorageStatus): string {
  switch (status.state) {
    case 'checking':
      return 'Storage: checking…';
    case 'encrypted':
      return `Storage: encrypted (SQLCipher ${status.cipherVersion})`;
    case 'unavailable':
      return 'Storage: not available on web';
    case 'key-missing':
      return "Storage: key missing - the database exists, but its key is not on this device, so it can't be opened. The file was left unchanged. To start over, clear the app's storage in Android Settings (Apps → this app → Storage → Clear storage). This deletes all data.";
    case 'error':
      return `Storage: error - ${status.message}`;
  }
}
