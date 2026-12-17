import { getAccessToken, refreshRememberedSession } from '../auth-token';

const MAX_PHOTO_BYTES = 550 * 1024;

// Downsizes and re-encodes an image in the browser until it fits the API's
// photo limit, then resolves it as a data URL.
export function imageToCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const localUrl = URL.createObjectURL(file);
    image.onload = async () => {
      URL.revokeObjectURL(localUrl);
      const maxEdge = 600;
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('This photo could not be prepared. Choose another image.'));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const baseWidth = canvas.width;
      const baseHeight = canvas.height;
      let blob: Blob | null = null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const quality = Math.max(0.5, 0.86 - attempt * 0.06);
        blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', quality));
        if (blob && blob.size < MAX_PHOTO_BYTES) break;
        canvas.width = Math.max(1, Math.round(baseWidth * Math.pow(0.8, attempt + 1)));
        canvas.height = Math.max(1, Math.round(baseHeight * Math.pow(0.8, attempt + 1)));
        const drawContext = canvas.getContext('2d');
        if (!drawContext) return reject(new Error('This photo could not be prepared. Choose another image.'));
        drawContext.drawImage(image, 0, 0, canvas.width, canvas.height);
      }
      if (!blob || blob.size >= MAX_PHOTO_BYTES) return reject(new Error('This photo is too large to prepare. Choose a smaller image.'));
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Photo conversion failed.'));
      reader.onerror = () => reject(new Error('Photo conversion failed.'));
      reader.readAsDataURL(blob);
    };
    image.onerror = () => { URL.revokeObjectURL(localUrl); reject(new Error('Choose a valid image file.')); };
    image.src = localUrl;
  });
}

// The photo endpoints require the bearer token, so an <img src> cannot be
// used; fetch the bytes and hand back a blob URL instead. Resolves null when
// no photo exists (404).
export async function fetchAuthPhotoObjectUrl(path: string): Promise<string | null> {
  const request = async (token: string | null) => fetch(path, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: token ? { Authorization: `Bearer ${token}`, Accept: 'image/*' } : { Accept: 'image/*' },
  });
  let response = await request(getAccessToken());
  if (response.status === 401) response = await request(await refreshRememberedSession());
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Photo could not be loaded.');
  return URL.createObjectURL(await response.blob());
}
