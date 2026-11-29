// Shared content detection. Extensions and browser-supplied MIME types are not trusted.
export const PHOTO_LIMIT = 35 * 1024 ** 2;
export const VIDEO_LIMIT = 32 * 1024 ** 2;
export const ZIP_LIMIT = 100 * 1024 ** 2;
export const IMPORT_LIMIT = 1000;
export function importPath(path) {
  if (typeof path !== 'string' || !path || path.length > 500 || /[\\\x00-\x1f\x7f]/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..') || /^[a-z]:/i.test(path)) throw new Error('Unsafe folder path. Use relative paths without “..”, backslashes or empty parts.');
  if (path.split('/').pop().length > 255) throw new Error('Filename exceeds 255 characters.');
  return path;
}
export function detectMedia(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  const s = (a, n) => String.fromCharCode(...b.slice(a, a + n));
  const type = (kind, ext, mime, preview = true) => ({ kind, ext, mime, preview });
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return type('photo','jpg','image/jpeg');
  if (s(0,8) === '\x89PNG\r\n\x1a\n') return type('photo','png','image/png');
  if (s(0,4) === 'RIFF' && s(8,4) === 'WEBP') return type('photo','webp','image/webp');
  if (['GIF87a','GIF89a'].includes(s(0,6))) return type('photo','gif','image/gif');
  if (s(0,2) === 'BM' && b.length >= 26) return type('photo','bmp','image/bmp');
  if (['II*\0','MM\0*'].includes(s(0,4))) return type('photo','tif','image/tiff',false);
  if (s(4,4) === 'ftyp' && b.length >= 16) {
    const brands = s(8, Math.min(56,b.length-8));
    if (/avif|avis/.test(brands)) return type('photo','avif','image/avif');
    if (/heic|heix|hevc|hevx|mif1|msf1/.test(brands)) return type('photo','heic','image/heic',false);
    if (brands.startsWith('qt  ')) return type('video','mov','video/quicktime');
    if (/isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV/.test(brands)) return type('video','mp4','video/mp4');
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 && s(0,Math.min(4096,b.length)).includes('webm')) return type('video','webm','video/webm');
  if (s(0,4) === 'PK\x03\x04' || s(0,4) === 'PK\x05\x06') return type('zip','zip','application/zip');
  return null;
}
export const rawPhoto = name => /\.(dng|cr2|cr3|nef|nrw|arw|raf|orf|rw2|pef|srw|raw)$/i.test(name);
export const unsupportedMedia = 'Unsupported or unreadable file. Use JPG, PNG, WebP, GIF, BMP, AVIF, HEIC/HEIF, TIFF, MP4, WebM, MOV or ZIP. Export camera RAW files as TIFF or JPEG first.';
