// Photo grid + full-screen viewer shared by the studio, couple and guest pages.
import { esc } from './ui.js';

// photos: [{id, …}], src(photo, 'thumb'|'full') → url, overlay(photo) → html for buttons on the tile.
export function gridHtml(photos, src, overlay = () => '') {
  if (!photos.length) return '';
  return `<div class="pgrid">${photos.map((p, i) => `
    <figure class="ph ${p.picked ? 'picked' : ''}" data-i="${i}" data-id="${p.id}">
      <img loading="lazy" src="${esc(src(p, 'thumb'))}" alt="Photo ${i + 1}" data-open="${i}" />
      ${overlay(p)}
    </figure>`).join('')}</div>`;
}

export function lightbox(photos, start, src, actions = () => '') {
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

// Downloads files one after another (browsers block many at once).
export async function downloadAll(urls, onProgress) {
  for (let n = 0; n < urls.length; n++) {
    const a = document.createElement('a');
    a.href = urls[n]; a.download = ''; document.body.append(a); a.click(); a.remove();
    onProgress?.(n + 1, urls.length);
    await new Promise((r) => setTimeout(r, 450));
  }
}
