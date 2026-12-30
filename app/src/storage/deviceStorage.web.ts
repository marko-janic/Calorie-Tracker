/**
 * Device-local storage on the web: localStorage. Weaker than Android's secure storage, because any
 * script on this origin can read it. The AI settings screen says so.
 */
import type { KeyValueStorage } from './deviceStorage';

export const deviceStorage: KeyValueStorage = {
  async getItem(key) {
    return localStorage.getItem(key);
  },
  async setItem(key, value) {
    localStorage.setItem(key, value);
  },
  async removeItem(key) {
    localStorage.removeItem(key);
  }
};
