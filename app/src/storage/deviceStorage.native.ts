/** Device-local storage on Android: expo-secure-store (Android Keystore-backed), for secrets and preferences alike. */
import * as SecureStore from 'expo-secure-store';

import type { KeyValueStorage } from './deviceStorage';

export const deviceStorage: KeyValueStorage = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key)
};
