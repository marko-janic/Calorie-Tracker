import { createAISettings } from './aiSettings';
import { aiStorage } from './aiStorage';

/** The device's AI settings. Local only: never synced, never part of the database. */
export const aiSettings = createAISettings(aiStorage);
