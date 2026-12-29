/**
 * AI settings storage on Android: expo-secure-store (Android Keystore-backed), for keys and preferences alike.
 */
import * as SecureStore from 'expo-secure-store';

import type { KeyValueStorage } from './aiSettings';

export const aiStorage: KeyValueStorage = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key)
};
