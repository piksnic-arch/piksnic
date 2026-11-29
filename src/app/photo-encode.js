// Turns a decoded photo into the JPEGs piksnic stores: a display copy and a small preview.
// Used inside the upload Web Workers (OffscreenCanvas) and on the page as a fallback (HEIC, TIFF, old browsers).

export const PREVIEW_SIDE = 520;
// direct: 4K display copy straight to the bucket. proxy: the smaller copy the standard upload accepts.
export const PROFILES = {
  direct: { side: 3840, quality: 0.9, maxBytes: 8_000_000, steps: [[3840, 0.84], [3200, 0.82]] },
  proxy: { side: 2048, quality: 0.85, maxBytes: 1_800_000, steps: [[2048, 0.7], [1600, 0.7]] },
};

const canvas = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
};
const jpeg = (c, q) => c.convertToBlob ? c.convertToBlob({ type: 'image/jpeg', quality: q })
  : new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('This photo could not be compressed.'))), 'image/jpeg', q));

function draw(img, side) {
  const w = img.width, h = img.height;
  if (!(w > 0 && h > 0)) throw new Error('This photo could not be read.');
  const k = Math.min(1, side / Math.max(w, h));
  const c = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

// img: an ImageBitmap (or canvas). Returns { full, thumb, width, height }.
export async function encodePhoto(img, profile = PROFILES.direct) {
  let c = draw(img, profile.side), full = await jpeg(c, profile.quality);
  for (const [side, q] of profile.steps) {
    if (full.size <= profile.maxBytes) break;
    if (side !== c.width && side !== c.height) c = draw(img, side);
    full = await jpeg(c, q);
  }
  const thumb = await jpeg(draw(img, PREVIEW_SIDE), 0.8);
  return { full, thumb, width: c.width, height: c.height };
}

export async function sha256Hex(blob) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}
