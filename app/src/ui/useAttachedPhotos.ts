import { useEffect, useRef, useState } from 'react';

import { type CompressionStep, MAX_PHOTOS } from '../ai/constants';
import { type AttachedPhoto, discardPhotos, type PhotoSource, pickPhotos, reencodePhoto } from '../ai/photos';
import { useSnackbar } from './SnackbarProvider';

/**
 * The photos attached to the AI import. They follow the compression step: when it changes in the AI settings, the
 * attached photos are encoded again. The picked images are deleted when a photo is removed or the screen closes.
 */
export function useAttachedPhotos(compression: CompressionStep) {
  const showSnackbar = useSnackbar();
  const [photos, setPhotos] = useState<AttachedPhoto[]>([]);
  const [picking, setPicking] = useState(false);
  const attached = useRef<AttachedPhoto[]>([]);
  const closed = useRef(false);

  useEffect(() => {
    discardPhotos(attached.current.filter((old) => !photos.some((photo) => photo.id === old.id)));
    attached.current = photos;
  }, [photos]);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      discardPhotos(attached.current);
    };
  }, []);

  useEffect(() => {
    const outdated = photos.filter((photo) => photo.compression !== compression);
    if (outdated.length === 0) {
      return;
    }
    let current = true;
    void Promise.all(outdated.map((photo) => reencodePhoto(photo, compression).catch(() => null))).then((encoded) => {
      if (!current) {
        return;
      }
      if (encoded.includes(null)) {
        showSnackbar("The new compression couldn't be applied to every photo. Remove the photo and add it again.");
      }
      setPhotos((list) =>
        list.map((photo) => {
          const index = outdated.indexOf(photo);
          // A photo that failed keeps its old copy and counts as done, otherwise it would be tried forever
          return index === -1 ? photo : (encoded[index] ?? { ...photo, compression });
        })
      );
    });
    return () => {
      current = false;
    };
  }, [photos, compression, showSnackbar]);

  const addPhotos = async (source: PhotoSource) => {
    setPicking(true);
    try {
      const picked = await pickPhotos(source, compression, photos.length);
      if (closed.current) {
        discardPhotos(picked.photos);
        return;
      }
      if (picked.problem) {
        showSnackbar(picked.problem);
      }
      setPhotos((current) => [...current, ...picked.photos].slice(0, MAX_PHOTOS));
    } finally {
      setPicking(false);
    }
  };

  return {
    photos,
    /** Photos are being picked or encoded, so the list is not ready to be sent. */
    preparing: picking || photos.some((photo) => photo.compression !== compression),
    addPhotos,
    removePhoto: (id: string) => setPhotos((current) => current.filter((photo) => photo.id !== id)),
    clearPhotos: () => setPhotos([])
  };
}
