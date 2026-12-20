/** Test-only hook for the visual tests (window.__e2e). Only compiled in when EXPO_PUBLIC_E2E=1. */
import type { Database } from '../db/client';
import { createEntries } from '../db/entries';
import { saveProfile } from '../db/profile';
import type { EntryInput, ProfileInput } from '../domain/types';

export interface E2EHook {
  /** True once the database is open and migrated */
  ready: boolean;
  seed: (entries: EntryInput[], profile: ProfileInput | null) => void;
}

declare global {
  interface Window {
    __e2e?: E2EHook;
  }
}

export function installE2EHook(db: Database): void {
  window.__e2e = {
    ready: true,
    seed: (entries, profile) => {
      if (entries.length > 0) {
        createEntries(db, entries);
      }
      if (profile) {
        saveProfile(db, profile);
      }
    }
  };
}
