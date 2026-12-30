/**
 * Platform specifics of in-app updates, implemented by platform.native.ts and platform.web.ts.
 * Metro picks the platform file; this declaration lets TypeScript resolve `./platform`.
 */
import type { UpdateBuild, UpdatePlatform } from './updater';

export declare const updateBuild: UpdateBuild;

export declare const updatePlatform: UpdatePlatform;
