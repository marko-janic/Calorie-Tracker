import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { compressionOption, CompressionStep, MAX_PHOTOS } from './constants';
import type { AIPhoto } from './types';

export type PhotoSource = 'camera' | 'library';

/** The picked image that a photo was made from. */
interface PhotoSourceImage {
  uri: string;
  width: number;
  height: number;
}

/**
 * A photo with what the strip shows. The base64 text is what is sent. The picked image is kept next to it, so the
 * photo can be encoded again with another compression step. Call discardPhotos when a photo is no longer needed.
 */
export interface AttachedPhoto extends AIPhoto {
  /** A data URI for the thumbnail. */
  uri: string;
  source: PhotoSourceImage;
  /** The step this copy was encoded with. */
  compression: CompressionStep;
}

export interface PickResult {
  photos: AttachedPhoto[];
  /** What went wrong, e.g. the camera permission was denied or some of the photos could not be read. */
  problem?: string;
}

/** Estimated size of the encoded photo in bytes. */
export function photoBytes(photo: AIPhoto): number {
  return Math.floor((photo.base64.length * 3) / 4);
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Deletes a cache file left behind by the picker or the manipulator. */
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
 * The re-encoding drops EXIF and GPS metadata, and the encoded cache file is deleted once the base64 text is in memory.
 */
async function encode(source: PhotoSourceImage, step: CompressionStep): Promise<Pick<AttachedPhoto, 'base64' | 'mimeType' | 'uri' | 'compression'>> {
  const { maxEdge, quality } = compressionOption(step);
  const context = ImageManipulator.manipulate(source.uri);
  if (maxEdge !== null && Math.max(source.width, source.height) > maxEdge) {
    context.resize(source.width >= source.height ? { width: maxEdge } : { height: maxEdge });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality, base64: true });
  deleteCacheFile(saved.uri);
  if (!saved.base64) {
    throw new Error('The encoded photo is empty');
  }
  return { base64: saved.base64, mimeType: 'image/jpeg', uri: `data:image/jpeg;base64,${saved.base64}`, compression: step };
}

async function toPhoto({ uri, width, height }: ImagePicker.ImagePickerAsset, step: CompressionStep): Promise<AttachedPhoto> {
  const source = { uri, width, height };
  try {
    return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, source, ...(await encode(source, step)) };
  } catch (cause) {
    deleteCacheFile(uri);
    throw cause;
  }
}

/** The same photo with another compression step, made from the picked image. */
export async function reencodePhoto(photo: AttachedPhoto, step: CompressionStep): Promise<AttachedPhoto> {
  return { ...photo, ...(await encode(photo.source, step)) };
}

/** Deletes the picked images of photos that were removed or sent. */
export function discardPhotos(photos: AttachedPhoto[]): void {
  photos.forEach((photo) => deleteCacheFile(photo.source.uri));
}

function unreadableProblem(failed: number, total: number): string {
  return total === 1 ? "This photo couldn't be read. Try another one." : `${failed} of ${total} photos couldn't be read. Try other ones.`;
}

/** Takes a photo or picks from the gallery, up to the number of free slots. */
export async function pickPhotos(source: PhotoSource, step: CompressionStep, attached: number): Promise<PickResult> {
  const slots = MAX_PHOTOS - attached;
  if (slots <= 0) {
    return { photos: [], problem: `You can attach up to ${MAX_PHOTOS} photos.` };
  }
  let result: ImagePicker.ImagePickerResult;
  try {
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
    result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  } catch {
    // On Android there may be no app to handle it. The browser's picker rejects the whole selection for one unknown file type.
    const problem =
      source === 'camera' && Platform.OS !== 'web'
        ? "The camera couldn't be opened. Choose a photo instead."
        : "The photos couldn't be opened. One of the files may not be a supported image.";
    return { photos: [], problem };
  }
  if (result.canceled) {
    return { photos: [] };
  }
  result.assets.slice(slots).forEach((asset) => deleteCacheFile(asset.uri));
  // One unreadable photo must not discard the others
  const settled = await Promise.allSettled(result.assets.slice(0, slots).map((asset) => toPhoto(asset, step)));
  const photos = settled.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value] : []));
  const failed = settled.length - photos.length;
  return failed === 0 ? { photos } : { photos, problem: unreadableProblem(failed, settled.length) };
}
