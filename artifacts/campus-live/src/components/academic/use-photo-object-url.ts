"use client";

import { useEffect, useState } from 'react';
import { fetchAuthPhotoObjectUrl } from '../../lib/photo';

/**
 * Loads a private photo (a path under /api) as a blob URL.
 * Returns null while loading and when no photo is available, so callers can
 * show their own placeholder. Bump `version` to refetch after an upload.
 */
export function usePhotoObjectUrl(path: string | null, version = 0): string | null {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setSrc(null);
    if (!path) return;
    void fetchAuthPhotoObjectUrl(path)
      .then(url => {
        if (!active) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
      })
      .catch(() => { if (active) setSrc(null); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, version]);

  return src;
}
