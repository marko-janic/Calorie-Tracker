import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { compressionOption, CompressionOption, CompressionStep, MAX_PHOTOS } from './constants';
import type { AIPhoto } from './types';

export type PhotoSource = 'camera' | 'library';

/** A photo with what the strip shows. It lives in memory only; the base64 text is what is sent. */
export interface AttachedPhoto extends AIPhoto {
  /** A data URI for the thumbnail. */
  uri: string;
}

export interface PickResult {
  photos: AttachedPhoto[];
  /** Set when nothing could be picked, e.g. the camera permission was denied. */
  problem?: string;
}

/** Estimated size of the encoded photo in bytes. */
export function photoBytes(photo: AIPhoto): number {
  return Math.floor((photo.base64.length * 3) / 4);
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Deletes a cache file left behind by the picker or the manipulator. The photo only lives in memory afterwards. */
function deleteCacheFile(uri: string | undefined): void {
  if (!uri || Platform.OS === 'web' || !uri.startsWith('file:')) {
    return;
  }
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best effort: the OS cleans the cache eventually
  }
}

/**
 * Re-encodes to JPEG, which also turns HEIC and other phone formats into something every provider accepts.
 * The re-encoding drops EXIF and GPS metadata, and the cache files are deleted once the base64 text is in memory.
 */
async function toPhoto(asset: ImagePicker.ImagePickerAsset, option: CompressionOption): Promise<AttachedPhoto> {
  const context = ImageManipulator.manipulate(asset.uri);
  let outputUri: string | undefined;
  try {
    const longest = Math.max(asset.width, asset.height);
    if (option.maxEdge !== null && longest > option.maxEdge) {
      context.resize(asset.width >= asset.height ? { width: option.maxEdge } : { height: option.maxEdge });
    }
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: option.quality, base64: true });
    outputUri = saved.uri;
    const base64 = saved.base64 ?? '';
    return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, base64, mimeType: 'image/jpeg', uri: `data:image/jpeg;base64,${base64}` };
  } finally {
    deleteCacheFile(outputUri);
    deleteCacheFile(asset.uri);
  }
}

/** Takes a photo or picks from the gallery, up to the number of free slots. */
export async function pickPhotos(source: PhotoSource, step: CompressionStep, attached: number): Promise<PickResult> {
  const slots = MAX_PHOTOS - attached;
  if (slots <= 0) {
    return { photos: [], problem: `You can attach up to ${MAX_PHOTOS} photos.` };
  }
  if (source === 'camera' && Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      return { photos: [], problem: 'Camera access was denied. Allow it in the app settings to take photos.' };
    }
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
    allowsMultipleSelection: source === 'library' && slots > 1,
    selectionLimit: slots
  };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) {
    return { photos: [] };
  }
  const option = compressionOption(step);
  result.assets.slice(slots).forEach((asset) => deleteCacheFile(asset.uri));
  try {
    const photos = await Promise.all(result.assets.slice(0, slots).map((asset) => toPhoto(asset, option)));
    return { photos: photos.filter((photo) => photo.base64) };
  } catch {
    return { photos: [], problem: "This photo couldn't be read. Try another one." };
  }
}
