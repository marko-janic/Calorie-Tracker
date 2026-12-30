/** The web has no in-app updates: reloading the page is enough. The updater is off and uses none of this. */
import { syncPlatform } from '../sync/platform';
import type { UpdateBuild, UpdatePlatform } from './updater';

const unavailable = async () => {
  throw new Error('In-app updates are not available on the web');
};

export const updateBuild: UpdateBuild = {
  os: 'web',
  applicationId: null,
  isDevelopment: __DEV__,
  installedVersion: syncPlatform.appVersion,
  iosLink: ''
};

export const updatePlatform: UpdatePlatform = {
  listDownloads: unavailable,
  download: unavailable,
  deleteDownload: unavailable,
  openInstaller: unavailable,
  openLink: unavailable
};
