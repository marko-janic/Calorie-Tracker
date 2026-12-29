import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { discardPhotos, pickPhotos, reencodePhoto } from './photos';

/** The files in the app cache. */
const mockFiles = new Set<string>();

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
}));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn()
}));
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate: jest.fn() } }));

const resize = jest.fn();
const launchLibrary = jest.mocked(ImagePicker.launchImageLibraryAsync);
const launchCamera = jest.mocked(ImagePicker.launchCameraAsync);

/** Lets the picker return these files. A name with "broken" can not be decoded. */
function pickerReturns(...names: string[]) {
  const assets = names.map((name) => ({ uri: `file:///cache/${name}`, width: 4000, height: 3000 }));
  assets.forEach((asset) => mockFiles.add(asset.uri));
  launchLibrary.mockResolvedValue({ canceled: false, assets } as ImagePicker.ImagePickerResult);
}

beforeEach(() => {
  jest.resetAllMocks();
  // Only the app has cache files to clean up, so every test project runs as Android
  jest.replaceProperty(Platform, 'OS', 'android');
  mockFiles.clear();
  let copies = 0;
  jest.mocked(ImageManipulator.manipulate).mockImplementation(
    (source) =>
      ({
        resize,
        renderAsync: async () => {
          if (!mockFiles.has(source as string) || (source as string).includes('broken')) {
            throw new Error('Could not decode the image');
          }
          return {
            saveAsync: async ({ compress }: { compress: number }) => {
              const uri = `file:///cache/copy-${++copies}.jpg`;
              mockFiles.add(uri);
              return { uri, base64: `quality-${compress}` };
            }
          };
        }
      }) as unknown as ReturnType<typeof ImageManipulator.manipulate>
  );
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: true } as ImagePicker.CameraPermissionResponse);
});

test('keeps the picked image until the photo is discarded, and never the encoded copy', async () => {
  pickerReturns('a.heic');

  const { photos, problem } = await pickPhotos('library', 'medium', 0);

  expect(problem).toBeUndefined();
  expect(photos).toHaveLength(1);
  expect([...mockFiles]).toEqual(['file:///cache/a.heic']);
  discardPhotos(photos);
  expect(mockFiles.size).toBe(0);
});

test('encodes a photo again from the picked image, not from the smaller copy', async () => {
  pickerReturns('a.heic');
  const [photo] = (await pickPhotos('library', 'original', 0)).photos;
  expect(resize).not.toHaveBeenCalled();

  const smaller = await reencodePhoto(photo, 'low');

  expect(ImageManipulator.manipulate).toHaveBeenLastCalledWith('file:///cache/a.heic');
  expect(resize).toHaveBeenCalledWith({ width: 768 });
  expect(smaller).toMatchObject({ id: photo.id, compression: 'low', base64: 'quality-0.7', uri: 'data:image/jpeg;base64,quality-0.7' });
  expect([...mockFiles]).toEqual(['file:///cache/a.heic']);
});

test('keeps the readable photos and says how many failed', async () => {
  pickerReturns('a.jpg', 'broken.heic', 'b.jpg');

  const { photos, problem } = await pickPhotos('library', 'medium', 0);

  expect(photos.map((photo) => photo.source.uri)).toEqual(['file:///cache/a.jpg', 'file:///cache/b.jpg']);
  expect(problem).toBe("1 of 3 photos couldn't be read. Try other ones.");
  expect(mockFiles.has('file:///cache/broken.heic')).toBe(false);
});

test('a single unreadable photo is reported', async () => {
  pickerReturns('broken.heic');

  expect(await pickPhotos('library', 'medium', 0)).toEqual({ photos: [], problem: "This photo couldn't be read. Try another one." });
});

test('deletes picked images beyond the free slots', async () => {
  pickerReturns('a.jpg', 'b.jpg');

  const { photos } = await pickPhotos('library', 'medium', 2);

  expect(photos).toHaveLength(1);
  expect([...mockFiles]).toEqual(['file:///cache/a.jpg']);
});

test('reports a picker that can not be opened', async () => {
  launchCamera.mockRejectedValue(new Error('MissingActivityToHandleIntent'));
  launchLibrary.mockRejectedValue(new Error('MissingActivityToHandleIntent'));

  expect(await pickPhotos('camera', 'medium', 0)).toEqual({ photos: [], problem: "The camera couldn't be opened. Choose a photo instead." });
  expect((await pickPhotos('library', 'medium', 0)).problem).toMatch(/couldn't be opened/);
});
