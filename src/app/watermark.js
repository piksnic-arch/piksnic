// Watermark: the studio's logo on every photo clients and guests see (an overlay on screen)
// and burned into every photo they download (drawn in the browser before saving).
// wm = { src, size (% of photo width), pos ('tl'…'br'), opacity (%) } or null.
export const WM_POS = ['tl', 'tc', 'tr', 'ml', 'c', 'mr', 'bl', 'bc', 'br'];

export const wmFrom = (g) => (g && +g.wm_on && g.wm_src ? {
  src: g.wm_src, size: Math.max(4, Math.min(60, +g.wm_size || 18)), pos: WM_POS.includes(g.wm_pos) ? g.wm_pos : 'br', opacity: Math.max(5, Math.min(100, +g.wm_opacity || 70)),
} : null);

// Where the logo sits, as fractions: x/y of the anchor and how the logo is shifted from it.
const place = (pos) => ({ x: pos[pos.length - 1] === 'l' ? 0 : pos.endsWith('r') ? 1 : 0.5, y: pos[0] === 't' ? 0 : pos[0] === 'b' ? 1 : 0.5 });
const MARGIN = 3; // % of the photo width

// The logo as an <img> laid over a photo tile (the tile must be position:relative).
export function wmTag(wm) {
  if (!wm) return '';
  const { x, y } = place(wm.pos);
  const left = x === 0 ? `${MARGIN}%` : x === 1 ? `${100 - MARGIN}%` : '50%';
  const top = y === 0 ? `${MARGIN}cqw` : y === 1 ? `calc(100% - ${MARGIN}cqw)` : '50%';
  return `<img class="wm-mark" src="${wm.src}" alt="" draggable="false" style="width:${wm.size}%;left:${left};top:${top};opacity:${wm.opacity / 100};transform:translate(${-x * 100}%,${-y * 100}%)" />`;
}

const logos = new Map();
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const logoFor = (src) => { if (!logos.has(src)) logos.set(src, loadImg(src)); return logos.get(src); };

// A photo with the logo drawn in, as a JPEG blob.
export async function wmBlob(url, wm) {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Photo not available');
  const raw = await r.blob();
  if (!wm) return raw;
  const [photo, logo] = await Promise.all([createImageBitmap(raw), logoFor(wm.src)]);
  const c = document.createElement('canvas');
  c.width = photo.width; c.height = photo.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(photo, 0, 0);
  const w = (photo.width * wm.size) / 100, h = (w * logo.naturalHeight) / logo.naturalWidth, m = (photo.width * MARGIN) / 100;
  const { x, y } = place(wm.pos);
  ctx.globalAlpha = wm.opacity / 100;
  ctx.drawImage(logo, x === 0 ? m : x === 1 ? c.width - m - w : (c.width - w) / 2, y === 0 ? m : y === 1 ? c.height - m - h : (c.height - h) / 2, w, h);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
}

export async function wmBytes(url, wm) { return new Uint8Array(await (await wmBlob(url, wm)).arrayBuffer()); }

export function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// Single-photo download links (<a download href="/api/photos/…">) save the watermarked photo instead.
export function wmDownloads(root, wm) {
  if (!wm) return () => {};
  const on = async (e) => {
    const a = e.target.closest('a[download][href^="/api/photos/"]');
    if (!a) return;
    e.preventDefault();
    try { saveBlob(await wmBlob(a.getAttribute('href'), wm), `photo-${a.getAttribute('href').split('/')[3]}.jpg`); } catch { /* photo not available */ }
  };
  root.addEventListener('click', on, true);
  return () => root.removeEventListener('click', on, true);
}
