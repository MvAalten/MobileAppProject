/**
 * Secret storage: small strings (keys, tokens) kept encrypted by the OS key store.
 *
 * Library: `expo-secure-store` (MIT), in use since ticket 4 (a decision, see
 * docs/decisions.md). On Android every value is AES-256-GCM encrypted under a key that is
 * generated inside, and never leaves, the Android Keystore; only the ciphertext is written
 * to `shared_prefs/SecureStore.xml`. Open source, no Google Play services, no network.
 *
 * Implementations: `secret-store.device.ts` (Android) and `secret-store.device.web.ts`
 * (web: rejects with `PlatformUnavailableError`).
 */
import type { Capability } from './common';

export type SecretStoreOptions = {
  /**
   * Namespace for the items (`keychainService` in expo-secure-store). On Android it is
   * part of the Keystore key alias, so changing it for existing data makes that data
   * unreadable. The database key uses `fitness-db`.
   */
  service: string;
};

export interface SecretStore extends Capability {
  /**
   * The value, or null if there is none or the key was invalidated; may reject with the
   * native error.
   */
  getItem(name: string): Promise<string | null>;
  /** Store `value`, replacing any value under the same name. */
  setItem(name: string, value: string): Promise<void>;
  /** Remove the item. Also resolves when there was none. */
  deleteItem(name: string): Promise<void>;
}

/** Creates a secret store for one namespace. */
export type CreateSecretStore = (options: SecretStoreOptions) => SecretStore;
