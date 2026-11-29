// Web Worker: hashes photo files and makes their display copy + preview off the page's main thread,
// so many photos are prepared at once while the page stays responsive.
import { encodePhoto, sha256Hex, PROFILES } from './photo-encode.js';

self.onmessage = async ({ data: { id, op, file, profile } }) => {
  try {
    if (op === 'hash') return self.postMessage({ id, hash: await sha256Hex(file) });
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { return self.postMessage({ id, decode: false }); } // HEIC/TIFF: decoded on the page instead
    try { self.postMessage({ id, ...(await encodePhoto(img, PROFILES[profile])) }); }
    finally { img.close(); }
  } catch (e) { self.postMessage({ id, error: e?.message || 'This photo could not be prepared.' }); }
};
