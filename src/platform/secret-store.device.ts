/**
 * Android secret store on expo-secure-store. The options are the ones ticket 4 chose for
 * the database key: no user authentication (no biometric gate), and on iOS (not built
 * yet) a Keychain item that is only readable on this device while it is unlocked.
 */
import * as SecureStore from 'expo-secure-store';

import type { CreateSecretStore } from './secret-store';

export const createSecretStore: CreateSecretStore = ({ service }) => {
  const options: SecureStore.SecureStoreOptions = {
    keychainService: service,
    requireAuthentication: false,
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  };
  return {
    support: 'available',
    getItem: (name) => SecureStore.getItemAsync(name, options),
    setItem: (name, value) => SecureStore.setItemAsync(name, value, options),
    deleteItem: (name) => SecureStore.deleteItemAsync(name, options),
  };
};
