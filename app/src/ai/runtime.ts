import { Platform } from 'react-native';

/** The two things that differ between the browser and the app. Tests mock this module. */
export function isWeb(): boolean {
  return Platform.OS === 'web';
}

/** Browsers know when the device has no connection; on Android a failed request is treated as offline. */
export function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}
