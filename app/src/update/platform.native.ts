/** In-app updates on Android, and prepared for iPhone. */
import * as Application from 'expo-application';
import { Directory, File, Paths } from 'expo-file-system';
import { Linking, Platform } from 'react-native';

import { syncPlatform } from '../sync/platform';
import type { UpdateBuild, UpdatePlatform } from './updater';

/** Where an iPhone gets the new version, e.g. a TestFlight link. While it is empty, iPhones never check for updates. */
const IOS_UPDATE_LINK = '';

const APK_MIME_TYPE = 'application/vnd.android.package-archive';

const downloads = () => new Directory(Paths.cache, 'updates');

export const updateBuild: UpdateBuild = {
  os: Platform.OS,
  applicationId: Application.applicationId,
  isDevelopment: __DEV__,
  installedVersion: syncPlatform.appVersion,
  iosLink: IOS_UPDATE_LINK
};

export const updatePlatform: UpdatePlatform = {
  async listDownloads() {
    const directory = downloads();
    if (!directory.exists) {
      return [];
    }
    return directory
      .list()
      .filter((item) => item instanceof File)
      .map((file) => ({ name: file.name, size: file.size ?? 0 }));
  },
  async download(url, name, { signal, onProgress }) {
    const directory = downloads();
    directory.create({ intermediates: true, idempotent: true });
    await File.downloadFileAsync(url, new File(directory, name), {
      idempotent: true,
      signal,
      onProgress: ({ bytesWritten }) => onProgress(bytesWritten)
    });
  },
  async deleteDownload(name) {
    new File(downloads(), name).delete();
  },
  // An ACTION_VIEW intent with this type brings up Android's own install screen
  openInstaller: (name) => new File(downloads(), name).preview({ mimeType: APK_MIME_TYPE }),
  async openLink(url) {
    await Linking.openURL(url);
  }
};
