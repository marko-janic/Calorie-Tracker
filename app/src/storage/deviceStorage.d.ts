/**
 * Key/value storage for device-local settings, implemented by deviceStorage.native.ts and deviceStorage.web.ts.
 * Nothing here is synced or part of the database. Each feature uses its own key prefix.
 * Metro picks the platform file; this declaration lets TypeScript resolve `./deviceStorage`.
 */
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export declare const deviceStorage: KeyValueStorage;
