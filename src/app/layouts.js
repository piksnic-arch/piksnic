// Gallery layout templates, shared by the client gallery and the live preview in the Gallery tab.
// Every layout works from each photo's own width/height and the space available, so any mix of
// portrait, landscape and square photos fits, on phones too.
export const LAYOUTS = [
  ['masonry', 'Masonry'],
  ['feature', 'Feature'],
  ['duo', 'Two & three'],
  ['pair', 'Side by side'],
  ['offset', 'Offset'],
  ['grid', 'Clean grid'],
  ['portrait', 'Portrait grid'],
  ['mosaic', 'Mixed sizes'],
  ['rows', 'Justified rows'],
  ['editorial', 'Editorial'],
  ['story', 'Story'],
];
export const LAYOUT_IDS = LAYOUTS.map(([k]) => k);

// Block layouts: a fixed arrangement of tiles that repeats down the page.
// cols = column widths, rows = row heights, h = block height as a share of its width,
// tiles = [row start, column start, row end, column end] for each photo.
const BLOCKS = {
  // big photo on the right, two stacked on the left
  feature: { cols: [1, 2], rows: [3, 2], h: 0.62, tiles: [[1, 2, 3, 3], [1, 1, 2, 2], [2, 1, 3, 2]] },
  // two wide photos over three
  duo: { cols: [1, 1, 1, 1, 1, 1], rows: [1, 1], h: 0.6, tiles: [[1, 1, 2, 4], [1, 4, 2, 7], [2, 1, 3, 3], [2, 3, 3, 5], [2, 5, 3, 7]] },
  // two tall photos, one narrow and one wide
  pair: { cols: [2, 3], rows: [1], h: 0.56, tiles: [[1, 1, 2, 2], [1, 2, 2, 3]] },
  // one small and one wide photo over three
  offset: { cols: [1, 1, 1], rows: [1, 1], h: 0.62, tiles: [[1, 2, 2, 4], [1, 1, 2, 2], [2, 1, 3, 2], [2, 2, 3, 3], [2, 3, 3, 4]] },
};

// Small drawings for the layout buttons.
export const LAYOUT_ICON = {
  feature: '<rect x="1" y="1" width="6" height="8"/><rect x="1" y="10" width="6" height="5"/><rect x="8" y="1" width="13" height="14"/>',
  duo: '<rect x="1" y="1" width="9.5" height="6.5"/><rect x="11.5" y="1" width="9.5" height="6.5"/><rect x="1" y="8.5" width="6" height="6.5"/><rect x="8" y="8.5" width="6" height="6.5"/><rect x="15" y="8.5" width="6" height="6.5"/>',
  pair: '<rect x="1" y="1" width="8" height="14"/><rect x="10" y="1" width="11" height="14"/>',
  offset: '<rect x="1" y="1" width="6" height="6.5"/><rect x="8" y="1" width="13" height="6.5"/><rect x="1" y="8.5" width="6" height="6.5"/><rect x="8" y="8.5" width="6" height="6.5"/><rect x="15" y="8.5" width="6" height="6.5"/>',
  masonry: '<rect x="1" y="1" width="6" height="8"/><rect x="1" y="10" width="6" height="5"/><rect x="8" y="1" width="6" height="5"/><rect x="8" y="7" width="6" height="8"/><rect x="15" y="1" width="6" height="9"/><rect x="15" y="11" width="6" height="4"/>',
  grid: '<rect x="1" y="1" width="6" height="6"/><rect x="8" y="1" width="6" height="6"/><rect x="15" y="1" width="6" height="6"/><rect x="1" y="8" width="6" height="6"/><rect x="8" y="8" width="6" height="6"/><rect x="15" y="8" width="6" height="6"/>',
  portrait: '<rect x="1" y="1" width="6" height="7"/><rect x="8" y="1" width="6" height="7"/><rect x="15" y="1" width="6" height="7"/><rect x="1" y="9" width="6" height="6"/><rect x="8" y="9" width="6" height="6"/><rect x="15" y="9" width="6" height="6"/>',
  mosaic: '<rect x="1" y="1" width="13" height="7"/><rect x="15" y="1" width="6" height="7"/><rect x="1" y="9" width="6" height="6"/><rect x="8" y="9" width="6" height="6"/><rect x="15" y="9" width="6" height="6"/>',
  rows: '<rect x="1" y="1" width="9" height="6"/><rect x="11" y="1" width="4" height="6"/><rect x="16" y="1" width="5" height="6"/><rect x="1" y="8" width="5" height="7"/><rect x="7" y="8" width="14" height="7"/>',
  editorial: '<rect x="1" y="1" width="20" height="7"/><rect x="1" y="9" width="9.5" height="6"/><rect x="11.5" y="9" width="9.5" height="6"/>',
  story: '<rect x="5" y="1" width="12" height="9"/><rect x="5" y="11" width="12" height="4"/>',
};

const ar = (p) => (p.width || 2) / (p.height || 3);
const n = (x) => Math.round(x * 100) / 100;
// Row-based layouts keep each photo's shape, but very tall or very wide photos are gently cropped
// so one odd photo never ends up as a thin sliver.
const car = (p) => Math.min(2.2, Math.max(2 / 3, ar(p)));

// layout: id; list: photos; width: px available; cols: the usual column count for this screen
// (2–3, or 1–2 with large photos); gap: px between photos; phone: small screen;
// fig(p, i, style, cls): one photo's HTML.
export function layoutHtml(layout, list, { width, cols, gap, phone, large, fig, maxH = Infinity }) {
  const items = list.map((p, i) => [p, i]);
  const W = Math.max(200, width);
  // Rows whose photos keep their shape and share one height (flex-grow by aspect ratio).
  const row = (r, cls = '', max = 0) => `<div class="lay-row ${cls}"${max ? ` style="max-width:${Math.round(max)}px"` : ''}>${r.map(([p, i]) => fig(p, i, `flex-grow:${n(car(p))};aspect-ratio:${n(car(p))}`, '')).join('')}</div>`;
  const rowWidth = (r) => r.reduce((s, [p]) => s + car(p), 0);
  // A single photo on its own row: never taller than it looks good.
  const single = (it, k) => row([it], 'one', Math.min(W, car(it[0]) * Math.min(W * k, maxH)));

  if (BLOCKS[layout]) {
    const B = BLOCKS[layout], size = B.tiles.length;
    const sum = (a) => a.reduce((s, x) => s + x, 0);
    const span = (sizes, a, b) => sum(sizes.slice(a - 1, b - 1)) / sum(sizes);
    // Shape of each tile, so each photo goes in the tile that suits it best (landscape in wide tiles, portrait in tall).
    const shape = B.tiles.map(([r1, c1, r2, c2]) => span(B.cols, c1, c2) / (span(B.rows, r1, r2) * B.h));
    const out = [];
    for (let at = 0; at < items.length; at += size) {
      const chunk = items.slice(at, at + size);
      if (chunk.length < size) { // a few photos left over: one even row
        const h = chunk.length === 1 ? 0.56 : 0.4;
        out.push(`<div class="lay-block" style="grid-template-columns:repeat(${chunk.length},minmax(0,1fr));aspect-ratio:${n(1 / h)}">${chunk.map(([p, i]) => fig(p, i, '', '')).join('')}</div>`);
        continue;
      }
      const left = [...chunk], put = Array(size);
      [...B.tiles.keys()].sort((a, b) => Math.abs(Math.log(shape[b])) - Math.abs(Math.log(shape[a]))).forEach((t) => {
        let best = 0;
        left.forEach(([p], k) => { if (Math.abs(Math.log(car(p) / shape[t])) < Math.abs(Math.log(car(left[best][0]) / shape[t]))) best = k; });
        put[t] = left.splice(best, 1)[0];
      });
      out.push(`<div class="lay-block" style="grid-template-columns:${B.cols.map((c) => `minmax(0,${c}fr)`).join(' ')};grid-template-rows:${B.rows.map((r) => `minmax(0,${r}fr)`).join(' ')};aspect-ratio:${n(1 / B.h)}">${B.tiles.map(([r1, c1, r2, c2], t) => fig(put[t][0], put[t][1], `grid-area:${r1}/${c1}/${r2}/${c2}`, '')).join('')}</div>`);
    }
    return `<div class="lay lay-blocks">${out.join('')}</div>`;
  }
  if (layout === 'grid' || layout === 'portrait') {
    const c = layout === 'grid' ? (large ? 2 : 3) : cols;
    const shape = layout === 'grid' ? '1/1' : '4/5';
    return `<div class="lay lay-cols" style="--cols:${c}">${items.map(([p, i]) => fig(p, i, `aspect-ratio:${shape}`, '')).join('')}</div>`;
  }
  if (layout === 'mosaic') {
    // Landscape photos span two columns; every few portraits become a large feature. Gaps fill themselves.
    const c = large ? 2 : Math.max(2, cols + (phone ? 0 : 1));
    const unit = (W - (c - 1) * gap) / c, rowH = Math.round(unit * 1.22);
    let k = 0;
    return `<div class="lay lay-mosaic" style="--cols:${c};--rowh:${rowH}px">${items.map(([p, i]) => {
      const a = ar(p);
      let cls = '';
      if (a > 1.15) cls = 'w2';
      else if (c >= 3 && a < 1 && ++k % 5 === 0) cls = 'w2 h2';
      return fig(p, i, '', cls);
    }).join('')}</div>`;
  }
  if (layout === 'rows') {
    const target = phone ? 150 : large ? 420 : 290;
    const rows = [];
    let r = [];
    for (const it of items) {
      r.push(it);
      if (rowWidth(r) * target + (r.length - 1) * gap >= W) { rows.push(r); r = []; }
    }
    let html = rows.map((x) => row(x)).join('');
    if (r.length) { // last row keeps the target height instead of stretching
      const used = rowWidth(r) * target + (r.length - 1) * gap;
      html += `<div class="lay-row">${r.map(([p, i]) => fig(p, i, `flex-grow:${n(car(p))};aspect-ratio:${n(car(p))}`, '')).join('')}<i class="lay-fill" style="flex-grow:${n(Math.max(0, W - used) / target)}"></i></div>`;
    }
    return `<div class="lay lay-rows">${html}</div>`;
  }
  if (layout === 'editorial') {
    // A rhythm of one large photo, a pair, one smaller centred photo, then a trio (pairs on phones).
    const pattern = phone ? [1, 2, 1, 2] : large ? [1, 2, 1, 2] : [1, 2, 1, 3];
    const out = [];
    let at = 0, step = 0;
    while (at < items.length) {
      const size = pattern[step % pattern.length];
      const chunk = items.slice(at, at + size);
      out.push(chunk.length === 1 ? single(chunk[0], step % 4 === 2 ? 0.58 : 0.72) : row(chunk));
      at += size; step++;
    }
    return `<div class="lay lay-rows lay-editorial">${out.join('')}</div>`;
  }
  if (layout === 'story') {
    return `<div class="lay lay-rows lay-story">${items.map((it) => single(it, phone ? 9 : 0.78)).join('')}</div>`;
  }
  // masonry (the original look): each photo goes into the shortest column so the order reads left to right.
  const heights = Array(cols).fill(0), buckets = [...Array(cols)].map(() => []);
  items.forEach((it) => {
    const k = heights.indexOf(Math.min(...heights));
    buckets[k].push(it);
    heights[k] += 1 / ar(it[0]);
  });
  return `<div class="lay lay-cols" style="--cols:${cols}">${buckets.map((b) => `<div class="lay-col">${b.map(([p, i]) => fig(p, i, `aspect-ratio:${p.width || 2}/${p.height || 3}`, '')).join('')}</div>`).join('')}</div>`;
}
