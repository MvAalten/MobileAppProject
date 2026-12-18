/**
 * Where the database key comes from.
 *
 * Ticket 3 only has the dev provider below. The next ticket adds a provider that
 * generates a random key once and keeps it in the Android Keystore, and replaces
 * `devKeyProvider` in `defaultKeyProvider`.
 */
export interface KeyProvider {
  /** Resolve to a raw 256-bit key as 64 hex characters. */
  getKey(): Promise<string>;
}

/**
 * DEV ONLY - NOT A SECRET. A fixed key so a development build can reopen its own
 * database after a reload. It is inside the `__DEV__` check, so Metro drops it from
 * release bundles.
 */
function devOnlyKey(): string {
  if (__DEV__) {
    return 'de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7de7d';
  }
  throw new Error('No dev database key in release builds.');
}

/**
 * Key provider for development builds only. In a release build (`isDev` false)
 * `getKey` throws, so no release can open the database with a hard-coded key.
 */
export function createDevKeyProvider(isDev: boolean = __DEV__): KeyProvider {
  return {
    async getKey() {
      if (!isDev) {
        throw new Error(
          'The dev key provider cannot be used in release builds. A Keystore-backed key provider is still to be added.',
        );
      }
      return devOnlyKey();
    },
  };
}

/** The provider the app uses today. The Keystore ticket replaces this. */
export const defaultKeyProvider: KeyProvider = createDevKeyProvider();
