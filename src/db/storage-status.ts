import { getDatabase } from './connection';
import { openDatabase } from './database';
import { DatabaseMigrationError, DatabaseTooNewError } from './errors';
import { DatabaseKeyMissingError, defaultKeyProvider, type KeyProvider } from './key-provider';
import { isDatabaseAvailable } from './native';

export type StorageStatus =
  | { state: 'checking' }
  | { state: 'encrypted'; cipherVersion: string; schemaVersion: number }
  | { state: 'unavailable' }
  /** `fitness.db` exists but its key is not in the Keystore. Nothing was changed. */
  | { state: 'key-missing' }
  /** `fitness.db` was written by a newer app version. Nothing was changed. */
  | { state: 'too-new'; foundVersion: number; supportedVersion: number }
  /** A backup or migration step failed and was rolled back; the backup was kept. */
  | { state: 'migration-failed'; message: string }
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
      return { state: 'encrypted', cipherVersion: db.cipherVersion, schemaVersion: db.schemaVersion };
    } catch (error) {
      if (error instanceof DatabaseKeyMissingError) return { state: 'key-missing' };
      if (error instanceof DatabaseTooNewError) {
        return {
          state: 'too-new',
          foundVersion: error.foundVersion,
          supportedVersion: error.supportedVersion,
        };
      }
      if (error instanceof DatabaseMigrationError) {
        return { state: 'migration-failed', message: error.message };
      }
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
      return `Storage: encrypted (SQLCipher ${status.cipherVersion}) · schema v${status.schemaVersion}`;
    case 'unavailable':
      return 'Storage: not available on web';
    case 'key-missing':
      return "Storage: key missing - the database exists, but its key is not on this device, so it can't be opened. The file was left unchanged. To start over, clear the app's storage in Android Settings (Apps → this app → Storage → Clear storage). This deletes all data.";
    case 'too-new':
      return `Storage: database is from a newer app version (schema v${status.foundVersion}; this app supports up to v${status.supportedVersion}). Update the app to open it. The file was left unchanged.`;
    case 'migration-failed':
      return `Storage: update failed - ${status.message}`;
    case 'error':
      return `Storage: error - ${status.message}`;
  }
}
