/**
 * Where the database key comes from: a random 256-bit key, generated once per install
 * and kept in the Android Keystore through the platform secret store (`@/platform`,
 * expo-secure-store underneath; see `native.ts`). Debug and release builds use the same
 * provider. The key is never logged and never put in an error message or the UI.
 */
import type { SecretStore } from '@/platform';

import { DATABASE_NAME } from './database';
import { isRawKey } from './key';
import { databaseFileExists, readSecret, secureRandomBytes, writeSecret } from './native';

export interface KeyProvider {
  /** Resolve to a raw 256-bit key as 64 hex characters. */
  getKey(): Promise<string>;
}

/** Name of the secret store item that holds the key. */
export const KEY_ITEM_NAME = 'sqlcipher_key_v1';

/** Key length in bytes (256 bits). */
export const KEY_BYTES = 32;

/**
 * The device functions the Keystore provider needs. `read` and `write` are the platform
 * `SecretStore`'s `getItem` and `setItem` (service `fitness-db`, see `native.ts`). Tests
 * pass fakes.
 */
export type KeyStoreBackend = {
  read: SecretStore['getItem'];
  write: SecretStore['setItem'];
  randomBytes(count: number): Promise<Uint8Array>;
  databaseExists(name: string): boolean | Promise<boolean>;
};

/**
 * `fitness.db` exists, but there is no key for it in the Keystore (for example a
 * database from ticket 3's dev key, or a key that was lost). The file is left as it is.
 */
export class DatabaseKeyMissingError extends Error {
  constructor() {
    super(
      `${DATABASE_NAME} exists, but its key is not in the Android Keystore. The file was not changed.`,
    );
    this.name = 'DatabaseKeyMissingError';
  }
}

/** The Keystore could not be read or written, or holds something that is not a key. */
export class DatabaseKeyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DatabaseKeyError';
  }
}

const deviceBackend: KeyStoreBackend = {
  read: readSecret,
  write: writeSecret,
  randomBytes: secureRandomBytes,
  databaseExists: databaseFileExists,
};

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

async function loadOrCreateKey(backend: KeyStoreBackend): Promise<string> {
  let stored: string | null;
  try {
    stored = await backend.read(KEY_ITEM_NAME);
  } catch (error) {
    throw new DatabaseKeyError('Could not read the database key from the Android Keystore.', {
      cause: error,
    });
  }

  if (stored !== null) {
    if (!isRawKey(stored)) {
      // Never overwrite: a broken entry is a bug to look at, not a reason to lose data.
      throw new DatabaseKeyError('The stored database key is not valid. It was not replaced.');
    }
    return stored;
  }

  // No key. Only create one if there is no database that an older key may belong to.
  let exists: boolean;
  try {
    exists = await backend.databaseExists(DATABASE_NAME);
  } catch (error) {
    throw new DatabaseKeyError(`Could not check whether ${DATABASE_NAME} exists.`, { cause: error });
  }
  if (exists) throw new DatabaseKeyMissingError();

  let bytes: Uint8Array;
  try {
    bytes = await backend.randomBytes(KEY_BYTES);
  } catch (error) {
    throw new DatabaseKeyError('Could not generate a random database key.', { cause: error });
  }
  if (!(bytes instanceof Uint8Array) || bytes.length !== KEY_BYTES) {
    throw new DatabaseKeyError('The random number generator returned the wrong number of bytes.');
  }
  const key = toHex(bytes);
  bytes.fill(0);

  try {
    await backend.write(KEY_ITEM_NAME, key);
  } catch (error) {
    throw new DatabaseKeyError('Could not store the new database key in the Android Keystore.', {
      cause: error,
    });
  }

  // Read it back, so a key that cannot be recovered is never used to create the database.
  let check: string | null;
  try {
    check = await backend.read(KEY_ITEM_NAME);
  } catch (error) {
    throw new DatabaseKeyError('Could not read back the new database key.', { cause: error });
  }
  if (check !== key) {
    throw new DatabaseKeyError('The new database key could not be read back from the Android Keystore.');
  }
  return key;
}

/**
 * Key provider backed by the Android Keystore. On the first call with no stored key and
 * no `fitness.db`, it generates 32 random bytes, stores them as 64 hex characters and
 * reads them back. If `fitness.db` (or its WAL, SHM or rollback-journal file) exists without a key, it throws
 * `DatabaseKeyMissingError` and changes nothing. Concurrent calls share one in-flight
 * promise, so two callers can never generate two different keys. After it settles the
 * next call reads the Keystore again; the key is not cached in this module.
 */
export function createKeystoreKeyProvider(backend: KeyStoreBackend = deviceBackend): KeyProvider {
  let inFlight: Promise<string> | null = null;
  return {
    getKey() {
      if (!inFlight) {
        inFlight = loadOrCreateKey(backend).finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}

/** The provider the app uses, in debug and release builds alike. */
export const defaultKeyProvider: KeyProvider = createKeystoreKeyProvider();
