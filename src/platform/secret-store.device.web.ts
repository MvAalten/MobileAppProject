/** Web has no Keystore. Every method rejects, and expo-secure-store stays out of the web bundle. */
import { unavailable } from './common';
import type { CreateSecretStore } from './secret-store';

export const createSecretStore: CreateSecretStore = () => ({
  support: 'unavailable',
  getItem: unavailable('secretStore', 'getItem'),
  setItem: unavailable('secretStore', 'setItem'),
  deleteItem: unavailable('secretStore', 'deleteItem'),
});
