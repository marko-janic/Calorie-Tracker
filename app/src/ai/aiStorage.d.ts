/**
 * The AI settings storage backend, implemented by aiStorage.native.ts (Android) and aiStorage.web.ts (web).
 * Metro picks the platform file; this declaration lets TypeScript resolve `./aiStorage`.
 */
import type { KeyValueStorage } from './aiSettings';

export declare const aiStorage: KeyValueStorage;
