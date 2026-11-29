// Photo grid + full-screen viewer shared by the studio, couple and guest pages.
import { esc } from './ui.js';
import { holdUpdates } from './updates.js';
import { wmBytes, wmBlob, saveBlob } from './watermark.js';

// photos: [{id, …}], src(photo, 'thumb'|'full') → url, overlay(photo) → html for buttons on the tile.
export function gridHtml(photos, src, overlay = () => '') {
  if (!photos.length) return '';
  return `<div class="pgrid">${photos.map((p, i) => `
    <figure class="ph ${p.picked ? 'picked' : ''}" data-i="${i}" data-id="${p.id}">
      <img loading="lazy" src="${esc(src(p, 'thumb'))}" alt="Photo ${i + 1}" data-open="${i}" />
      ${overlay(p)}
    </figure>`).join('')}</div>`;
}

export function lightbox(photos, start, src, actions = () => '', wm = null) {
  let i = start;
  const d = document.createElement('dialog');
  d.className = 'lightbox';
  const draw = () => {
    const p = photos[i];
    d.innerHTML = `
      <img src="${esc(src(p, 'full'))}" alt="Photo ${i + 1} of ${photos.length}" />
      <button class="lb-x" data-lb="close" aria-label="Close">×</button>
      <button class="lb-prev" data-lb="prev" aria-label="Previous">‹</button>
      <button class="lb-next" data-lb="next" aria-label="Next">›</button>
      <div class="lb-bar"><span>${i + 1} / ${photos.length}</span><div>${actions(p)}</div></div>`;
    if (wm) { // show the large photo with the studio's logo drawn in
      const im = d.querySelector('img'); im.style.visibility = 'hidden';
      wmBlob(src(p, 'full'), wm).then((b) => { if (im.isConnected) { im.src = URL.createObjectURL(b); im.style.visibility = ''; } }).catch(() => { im.style.visibility = ''; });
    }
  };
  const move = (k) => { i = (i + k + photos.length) % photos.length; draw(); };
  draw();
  document.body.append(d);
  d.showModal();
  const close = () => { d.close(); d.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'ArrowRight') move(1); if (e.key === 'ArrowLeft') move(-1); };
  document.addEventListener('keydown', key);
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lb]');
    if (e.target === d) return close();
    if (!b) return;
    if (b.dataset.lb === 'close') close();
    if (b.dataset.lb === 'prev') move(-1);
    if (b.dataset.lb === 'next') move(1);
  });
  return { redraw: draw, close, current: () => photos[i] };
}

// Downloads several photos as one .zip file (browsers and phones block many separate downloads).
// One photo is downloaded directly. Photos are stored as-is (JPEGs do not compress further).
// With a watermark (wm), every photo is saved with the studio's logo drawn in.
// names (optional): a file name per photo, e.g. the original camera file names (duplicates get " (2)").
export async function downloadAll(urls, onProgress, name = 'photos', wm = null, names = null) {
  const releaseUpdate = holdUpdates();
  try {
  if (!urls.length) throw new Error('There are no photos to download.');
  const fileName = uniqueNames(urls.length, names, name);
  if (urls.length === 1 && names) {
    const r = await fetch(urls[0], { credentials: 'same-origin' });
    if (!r.ok) throw new Error('The photo could not be downloaded. Please try again.');
    saveBlob(await r.blob(), fileName[0]);
    onProgress?.(1, 1);
    return;
  }
  if (urls.length === 1 && wm) { saveBlob(await wmBlob(urls[0], wm), `${name}.jpg`); onProgress?.(1, 1); return; }
  if (urls.length === 1) {
    const r = await fetch(urls[0], { credentials: 'same-origin' });
    if (!r.ok) throw new Error('The photo could not be downloaded. Please try again.');
    saveBlob(await r.blob(), `${name}.jpg`);
    onProgress?.(1, 1);
    return;
  }
  const files = [];
  let done = 0;
  const queue = urls.map((u, i) => [u, i]);
  const worker = async () => {
    while (queue.length) {
      const [u, i] = queue.shift();
      if (wm) { files[i] = [fileName[i], await wmBytes(u, wm)]; } else {
        const r = await fetch(u, { credentials: 'same-origin' });
        if (!r.ok) throw new Error(`Photo ${i + 1} could not be downloaded. No ZIP was saved. Please try again.`);
        files[i] = [fileName[i], new Uint8Array(await r.arrayBuffer())];
      }
      onProgress?.(++done, urls.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const blob = zipStore(files);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${name}.zip`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } finally { releaseUpdate(); }
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (d) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function uniqueNames(n, names, base) {
  const seen = new Map();
  return Array.from({ length: n }, (_, i) => {
    let f = names?.[i] ? String(names[i]).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim() : '';
    if (!f) f = `${base}-${String(i + 1).padStart(4, '0')}.jpg`;
    const key = f.toLowerCase(), c = (seen.get(key) || 0) + 1; seen.set(key, c);
    return c === 1 ? f : f.replace(/(\.[^.]*)?$/, (ext) => ` (${c})${ext}`);
  });
}

// Minimal zip writer (no compression).
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const [fname, data] of files) {
    const nm = enc.encode(fname), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
    parts.push(h, nm, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, offset, true);
    central.push(c, nm);
    offset += 30 + nm.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
