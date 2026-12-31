import { deviceStorage } from '../storage/deviceStorage';
import { createAISettings } from './aiSettings';

/** The device's AI settings. Local only: never synced, never part of the database. */
export const aiSettings = createAISettings(deviceStorage);
