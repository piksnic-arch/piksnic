// Watermark: the studio's logo on every photo clients and guests see (an overlay on screen)
// and burned into every photo they download (drawn in the browser before saving).
// wm = { src, size (% of photo width), x, y (0 = left/top edge … 1 = right/bottom edge, the logo always stays
// inside the photo), opacity (%), color ('' = logo's own colours, or #rrggbb), invert (negative colours) } or null.
export const WM_POS = ['tl', 'tc', 'tr', 'ml', 'c', 'mr', 'bl', 'bc', 'br'];
// The 9 quick spots as x/y.
export const posXY = (pos) => ({ x: pos[pos.length - 1] === 'l' ? 0 : pos.endsWith('r') ? 1 : 0.5, y: pos[0] === 't' ? 0 : pos[0] === 'b' ? 1 : 0.5 });

export const wmFrom = (g) => {
  if (!(g && +g.wm_on && g.wm_src)) return null;
  const pos = WM_POS.includes(g.wm_pos) ? g.wm_pos : 'br', p = posXY(pos);
  const xy = (v, d) => (v === undefined || v === null || v === '' || +v < 0 ? d : Math.max(0, Math.min(1, +v / 100)));
  return {
    src: g.wm_src, size: Math.max(4, Math.min(60, +g.wm_size || 18)), x: xy(g.wm_x, p.x), y: xy(g.wm_y, p.y),
    opacity: Math.max(5, Math.min(100, +g.wm_opacity || 70)), color: /^#[0-9a-f]{6}$/i.test(g.wm_color || '') ? g.wm_color : '', invert: !!+g.wm_invert,
  };
};
const MARGIN = 3; // % of the photo width
// Colour after the invert effect.
const inv = (hex) => '#' + (0xffffff ^ parseInt(hex.slice(1), 16)).toString(16).padStart(6, '0');

// The logo laid over a photo tile (the tile must be position:relative). With a colour, the logo's shape is
// filled with that colour (its transparent parts stay transparent); invert turns dark into light and back.
export function wmTag(wm) {
  if (!wm) return '';
  const left = `calc(${MARGIN}% + ${wm.x} * ${100 - 2 * MARGIN}%)`, top = `calc(${MARGIN}cqw + ${wm.y} * (100% - ${2 * MARGIN}cqw))`;
  const base = `width:${wm.size}%;left:${left};top:${top};opacity:${wm.opacity / 100};transform:translate(${-wm.x * 100}%,${-wm.y * 100}%)`;
  if (wm.color) {
    const c = wm.invert ? inv(wm.color) : wm.color, m = `url('${wm.src}') center/contain no-repeat`;
    return `<span class="wm-mark wm-tint" style="${base};background:${c};-webkit-mask:${m};mask:${m}"><img src="${wm.src}" alt="" draggable="false" /></span>`;
  }
  return `<span class="wm-mark" style="${base}"><img src="${wm.src}" alt="" draggable="false"${wm.invert ? ' style="filter:invert(1)"' : ''} /></span>`;
}

const logos = new Map();
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const logoFor = (src) => { if (!logos.has(src)) logos.set(src, loadImg(src)); return logos.get(src); };
// The logo with its colour and invert applied, keeping transparency.
const styled = new Map();
const styledLogo = (wm) => {
  const key = `${wm.src}|${wm.color}|${wm.invert}`;
  if (!styled.has(key)) styled.set(key, logoFor(wm.src).then((logo) => {
    if (!wm.color && !wm.invert) return logo;
    const c = document.createElement('canvas'); c.width = logo.naturalWidth; c.height = logo.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(logo, 0, 0);
    if (wm.color) { x.globalCompositeOperation = 'source-in'; x.fillStyle = wm.invert ? inv(wm.color) : wm.color; x.fillRect(0, 0, c.width, c.height); }
    else { const d = x.getImageData(0, 0, c.width, c.height), p = d.data; for (let i = 0; i < p.length; i += 4) { p[i] = 255 - p[i]; p[i + 1] = 255 - p[i + 1]; p[i + 2] = 255 - p[i + 2]; } x.putImageData(d, 0, 0); }
    return c;
  }));
  return styled.get(key);
};

// A photo with the logo drawn in, as a JPEG blob.
export async function wmBlob(url, wm) {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Photo not available');
  const raw = await r.blob();
  if (!wm) return raw;
  const [photo, logo] = await Promise.all([createImageBitmap(raw), styledLogo(wm)]);
  const c = document.createElement('canvas');
  c.width = photo.width; c.height = photo.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(photo, 0, 0);
  const lw = logo.naturalWidth || logo.width, lh = logo.naturalHeight || logo.height;
  const w = (photo.width * wm.size) / 100, h = (w * lh) / lw, m = (photo.width * MARGIN) / 100;
  ctx.globalAlpha = wm.opacity / 100;
  ctx.drawImage(logo, m + wm.x * (c.width - 2 * m - w), m + wm.y * (c.height - 2 * m - h), w, h);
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

// Clean up an uploaded logo before saving it: keep real transparency, remove a plain (white, coloured or
// fake checkerboard) background that touches the edges, and trim empty space so placement is exact.
// Returns { blob (PNG), removed (background taken out), plain (could not find a see-through background) }.
export async function cleanLogo(file) {
  const im = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(im.width, im.height));
  const W = Math.max(1, Math.round(im.width * k)), H = Math.max(1, Math.round(im.height * k));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(im, 0, 0, W, H);
  const data = cx.getImageData(0, 0, W, H), px = data.data;
  const border = [];
  for (let x = 0; x < W; x++) border.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) border.push(y * W, y * W + W - 1);
  const opaqueEdge = border.filter((i) => px[i * 4 + 3] > 200).length / border.length;
  let removed = false, plain = false;
  if (opaqueEdge > 0.6) {
    // The edge colours: one plain colour, or the two greys of a fake checkerboard.
    const counts = new Map();
    border.forEach((i) => { const q = `${px[i * 4] >> 4},${px[i * 4 + 1] >> 4},${px[i * 4 + 2] >> 4}`; counts.set(q, (counts.get(q) || 0) + 1); });
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).filter(([, n]) => n > border.length * 0.12);
    const share = top.reduce((s, [, n]) => s + n, 0) / border.length;
    const bg = top.map(([q]) => { const ids = border.filter((i) => `${px[i * 4] >> 4},${px[i * 4 + 1] >> 4},${px[i * 4 + 2] >> 4}` === q); const avg = (o) => ids.reduce((s, i) => s + px[i * 4 + o], 0) / ids.length; return [avg(0), avg(1), avg(2)]; });
    if (share > 0.75 && bg.length) {
      const T = 34; // colour distance that still counts as background; up to 2×T fades out softly
      const dist = (i) => Math.min(...bg.map(([r, g, b]) => Math.hypot(px[i * 4] - r, px[i * 4 + 1] - g, px[i * 4 + 2] - b)));
      const alpha = new Uint8ClampedArray(W * H).fill(255), seen = new Uint8Array(W * H), stack = [];
      border.forEach((i) => { if (dist(i) < 2 * T) { stack.push(i); seen[i] = 1; } });
      let cleared = 0;
      while (stack.length) {
        const i = stack.pop(), d = dist(i);
        alpha[i] = d <= T ? 0 : Math.round(((d - T) / T) * 255);
        if (d > T) continue; // soft edge: fade, but do not spread into the logo
        cleared++;
        const x = i % W, y = (i / W) | 0;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && !seen[j] && dist(j) < 2 * T) { seen[j] = 1; stack.push(j); }
      }
      if (cleared < W * H * 0.97) { // never wipe out the whole picture
        for (let i = 0; i < W * H; i++) px[i * 4 + 3] = Math.min(px[i * 4 + 3], alpha[i]);
        removed = true;
      } else plain = true;
    } else plain = true;
  }
  // Trim see-through space around the logo.
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  cx.putImageData(data, 0, 0);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  const blob = await new Promise((ok) => out.toBlob(ok, 'image/png'));
  return { blob, removed, plain };
}
