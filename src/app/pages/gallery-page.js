// Shareable client gallery (/p/<token>), in the quiet Pixieset manner: a cover (inset, full or split),
// a slim bar with sections and icon actions, and a plain masonry grid with generous spacing.
// Works for any shoot: weddings, portraits, events, families, brands.
import { api, esc, fmtRange, toast, copyText, logoHtml } from '../ui.js';
import { downloadAll } from '../gallery.js';
import { layoutHtml, LAYOUT_IDS } from '../layouts.js';
import { wmFrom, wmTag, wmBlob, wmDownloads } from '../watermark.js';
import { session } from '../main.js';
import { landing } from './landing.js';
import { hostPackage } from '../packages.js';
import { videoCard } from '../videos.js';

const ICON = {
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-9.2-9.1C1.7 8 3.6 4.7 7 4.7c2 0 3.6 1.2 5 3 1.4-1.8 3-3 5-3 3.4 0 5.3 3.3 4.2 6.5-1.6 4.5-9.2 9.1-9.2 9.1z"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5l6 5.5-6 5.5M20 10.5h-8.5C7.4 10.5 4 13.3 4 18.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
};

let cleanup = null;

export async function galleryPage(app, token) {
  cleanup?.();
  let g;
  try { g = await api('/gallery/' + token); }
  catch (ex) {
    // No access yet: the landing page with "Start Here" → "Who are you?", where they enter their access key.
    if (ex.status === 401 || ex.status === 403) return landing(app, session, true);
    document.body.className = 'gal gal-ivory';
    app.innerHTML = `<main class="gal-missing"><p class="gal-eyebrow">Gallery</p><h1>${esc(ex.message || 'Gallery not found')}</h1><p>Please check the link with your photographer.</p></main>`;
    return;
  }
  // Design preview from the photographer's Gallery tab: ?d_cover=split&d_font=classic… (changes only this view)
  const q = new URLSearchParams(location.search);
  for (const k of ['style', 'cover', 'font', 'size', 'gap', 'layout', 'corner', 'title', 'subtitle', 'wm_on', 'wm_size', 'wm_pos', 'wm_opacity', 'wm_x', 'wm_y', 'wm_color', 'wm_invert']) if (q.has('d_' + k) && (k !== 'title' || q.get('d_title'))) g[k] = q.get('d_' + k);
  if (q.has('d_focus')) g.focus = +q.get('d_focus');
  if (q.has('d_cover_id') && g.photos.some((p) => p.id === +q.get('d_cover_id'))) g.cover_id = +q.get('d_cover_id');
  if (q.has('embed')) g.preview = false;
  document.body.className = `gal gal-${g.style || 'ivory'} gal-f-${g.font || 'modern'} gal-c-${g.cover || 'inset'} gal-s-${g.size || 'regular'} gal-g-${g.gap || 'airy'} gal-r-${g.corner || 'square'}`;
  const layout = LAYOUT_IDS.includes(g.layout) ? g.layout : 'masonry';
  document.title = `${g.title} · ${g.studio}`;
  const src = (p, kind) => `/api/photos/${p.id}/${kind}`;
  const dl = (p) => `/api/photos/${p.id}/full?download=1`;
  const FAV = 'fav:' + token;
  let savedFavs = [];
  try { const parsed = JSON.parse(localStorage.getItem(FAV) || '[]'); if (Array.isArray(parsed)) savedFavs = parsed; } catch { /* Ignore damaged local favourites. */ }
  const favs = new Set(g.client && g.picks_sent ? g.picks : savedFavs);
  if (g.client) g.picks.forEach((id) => favs.add(id));
  const saveFavs = () => localStorage.setItem(FAV, JSON.stringify([...favs]));
  let sent = !!g.picks_sent;
  const sendLabel = () => (sent ? 'Favourites sent' : `Send ${favs.size || ''} favourites to ${g.studio}`.replace('  ', ' '));
  const sub = g.subtitle || (g.start_date ? fmtRange(g.start_date, g.end_date) : '');
  const cover = g.cover === 'none' ? null : g.photos.find((p) => p.id === g.cover_id);
  const wm = wmFrom(g); // the studio's logo on every photo, if turned on for this gallery
  let section = 'all';
  const videos = g.videos || [];
  const tabs = [['all', videos.length ? 'All media' : 'All photos'], ...(videos.length ? [['videos', 'Videos']] : []), ...g.sections.map((s) => [String(s.id), s.name])];
  const shown = () => g.photos.filter((p) => section === 'all' || (section === 'fav' ? favs.has(p.id) : String(p.event_id) === section));

  app.innerHTML = `
  ${g.preview ? `<div class="gal-preview">Preview · only you can see this until you share the gallery</div>` : ''}
  <header class="gal-hero">
    <div class="gal-cover">${cover ? `<img class="gal-hero-img" src="${src(cover, 'full')}" alt="" style="object-position:50% ${g.focus}%" />` : ''}</div>
    <div class="gal-hero-text">
      <p class="gal-studio">${esc(g.studio)}</p>
      <h1>${esc(g.title)}</h1>
      ${sub ? `<p class="gal-date">${esc(sub)}</p>` : ''}
      <button class="gal-view" data-view>View gallery</button>
    </div>
  </header>
  <nav class="gal-bar" aria-label="Gallery">
    <div class="gal-name"><b>${esc(g.title)}</b><small>${esc(g.studio)}</small></div>
    <div class="gal-tabs ${tabs.length < 2 ? 'solo' : ''}" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-sec="${k}" class="${k === section ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
    <div class="gal-acts">
      ${g.photos.length ? `<button data-act="fav" aria-label="Favourites" data-tip="Favourites">${ICON.heart}<em class="gal-count">${favs.size || ''}</em></button>` : ''}
      ${g.download && g.photos.length ? `<button data-act="download" aria-label="Download photos" data-tip="Download photos">${ICON.down}</button>` : ''}
      <button data-act="share" aria-label="Share" data-tip="Share">${ICON.share}</button>
      ${g.photos.length ? `<button data-act="slideshow" aria-label="Slideshow" data-tip="Slideshow">${ICON.play}</button>` : ''}
      ${g.client && g.photos.length ? `<button class="gal-send" data-send ${sent ? 'disabled' : ''}>${esc(sendLabel())}</button>` : ''}
    </div>
  </nav>
  <main class="gal-main">
    <div data-host-package></div>
    <section data-gallery-videos></section>
    <p class="gal-sec-title" aria-live="polite"></p>
    <div class="gal-grid"></div>
  </main>
  <footer class="gal-foot">
    <p class="gal-foot-name">${esc(g.studio)}</p>
    ${g.studio_website ? `<a class="gal-foot-web" href="${esc(/^https?:/.test(g.studio_website) ? g.studio_website : 'https://' + g.studio_website)}" target="_blank" rel="noopener">${esc(g.studio_website.replace(/^https?:\/\//, ''))}</a>` : ''}
    <button class="gal-top" data-top>Back to top</button>
    ${g.guest_link ? `<a class="gal-foot-web" href="${g.guest_link}" data-link>Find your photos with a selfie</a>` : ''}
    <a class="gal-made" href="/" target="_blank" rel="noopener">Delivered with ${logoHtml()}</a>
  </footer>`;

  hostPackage(app.querySelector('[data-host-package]'), g, () => galleryPage(app, token));
  const grid = app.querySelector('.gal-grid'), bar = app.querySelector('.gal-bar');
  const secTitle = app.querySelector('.gal-sec-title');

  // Masonry: put each photo in the shortest column so the order still reads left to right.
  let cols = 0, list = [], drawnW = 0;
  const large = g.size === 'large';
  const colCount = () => (large ? (innerWidth < 640 ? 1 : 2) : innerWidth < 640 ? 2 : innerWidth < 1100 ? 2 : 3);
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -40px 0px' });
  let videoSection = '';
  const draw = () => {
    const clips = videos.filter(v => section === 'all' || section === 'videos' || String(v.event_id) === section);
    const videoBox = app.querySelector('[data-gallery-videos]');
    if (videoSection !== section) {
      videoSection = section;
      videoBox.innerHTML = clips.length ? `<h2 class="h2">Videos</h2><div class="video-grid">${clips.map(v => videoCard(v)).join('')}</div>` : '';
    }
    list = shown();
    cols = colCount();
    const label = section === 'all' ? '' : section === 'fav' ? 'Favourites' : tabs.find(([k]) => k === section)?.[1];
    secTitle.textContent = label && (list.length || !clips.length) ? `${label} · ${list.length} photo${list.length === 1 ? '' : 's'}` : '';
    if (!list.length) {
      grid.innerHTML = clips.length ? '' : `<p class="gal-empty">${section === 'fav' ? 'Tap the heart on any photo to keep it here.' : 'Photos will appear here soon.'}</p>`;
      return;
    }
    // The layout template the photographer chose (Gallery tab); sizes come from each photo and the screen.
    drawnW = grid.clientWidth;
    grid.innerHTML = layoutHtml(layout, list, {
      width: drawnW, cols, gap: parseFloat(getComputedStyle(grid).columnGap) || 0, phone: innerWidth < 640, large, maxH: innerHeight * 0.86,
      fig: (p, i, style, cls) => `
      <figure class="gal-ph ${cls} ${favs.has(p.id) ? 'faved' : ''}" style="${style}" data-i="${i}">
        <img src="${src(p, 'thumb')}" alt="Photo ${i + 1}" loading="lazy" decoding="async" />${wmTag(wm)}
        <div class="gal-ph-acts">
          <button data-heart="${p.id}" aria-label="Favourite" aria-pressed="${favs.has(p.id)}">${ICON.heart}</button>
          ${g.download ? `<a href="${dl(p)}" download aria-label="Download">${ICON.down}</a>` : ''}
        </div>
      </figure>`,
    });
    grid.querySelectorAll('img').forEach((im) => { if (im.complete) im.classList.add('ld'); else im.onload = () => im.classList.add('ld'); });
    grid.querySelectorAll('.gal-ph').forEach((f) => io.observe(f));
  };

  const toggleFav = (id) => {
    if (g.client && sent) { toast('Your favourites have been sent. Ask your photographer to reopen selections.'); return favs.has(id); }
    if (favs.has(id)) favs.delete(id); else favs.add(id);
    saveFavs();
    app.querySelector('.gal-count').textContent = favs.size || '';
    const sb = app.querySelector('[data-send]'); if (sb) sb.textContent = sendLabel();
    grid.querySelectorAll(`[data-heart="${id}"]`).forEach((b) => { b.setAttribute('aria-pressed', favs.has(id)); b.closest('.gal-ph').classList.toggle('faved', favs.has(id)); });
    if (section === 'fav') draw();
    return favs.has(id);
  };

  const setSection = (k) => {
    section = k;
    app.querySelectorAll('[data-sec]').forEach((b) => b.classList.toggle('on', b.dataset.sec === k));
    app.querySelector('[data-act=fav]')?.classList.toggle('on', k === 'fav');
    const slideshow = app.querySelector('[data-act=slideshow]');
    if (slideshow) slideshow.hidden = k === 'videos';
    draw();
    const y = bar.getBoundingClientRect().top + scrollY;
    if (scrollY > y) scrollTo({ top: y, behavior: 'smooth' });
  };

  const shareLink = () => `${location.origin}/p/${token}`;
  const share = async (anchor = app.querySelector('[data-act=share]')) => {
    if (!(anchor instanceof Element)) anchor = app.querySelector('[data-act=share]');
    if (g.preview) return toast('Share the gallery first (in the Gallery tab of this wedding).');
    if (navigator.share) { try { await navigator.share({ title: g.title, text: `Photos from ${g.title}`, url: shareLink() }); return; } catch { /* closed */ } }
    menu(anchor, [
      ['Copy link', () => copyText(shareLink())],
      ['Send on WhatsApp', () => open(`https://wa.me/?text=${encodeURIComponent(`Photos from ${g.title}: ${shareLink()}`)}`, '_blank', 'noopener')],
    ]);
  };
  const download = () => {
    const sec = list.length && section !== 'all';
    const items = [[`All photos (${g.photos.length})`, () => downloadSet(g.photos)]];
    if (sec) items.unshift([`This section (${list.length})`, () => downloadSet(list)]);
    if (favs.size) items.push([`Favourites (${favs.size})`, () => downloadSet(g.photos.filter((p) => favs.has(p.id)))]);
    menu(app.querySelector('[data-act=download]'), items);
  };
  let busy = false;
  const downloadSet = async (ps) => {
    if (busy) return toast('A download is already being prepared');
    busy = true;
    const btn = app.querySelector('[data-act=download]');
    toast(ps.length > 1 ? `Preparing ${ps.length} photos as one zip file…` : 'Downloading…');
    try {
      await downloadAll(ps.map(dl), (n, t) => { if (t > 1) btn.dataset.tip = n < t ? `Preparing ${n}/${t}` : 'Download'; }, (g.title || 'photos').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'photos', wm);
      if (ps.length > 1) toast('Download ready. Check your Downloads.');
    } catch { toast('The download stopped. Please check your connection and try again.'); }
    finally { busy = false; btn.dataset.tip = 'Download'; }
  };

  app.querySelector('[data-view]').onclick = () => scrollTo({ top: bar.getBoundingClientRect().top + scrollY, behavior: 'smooth' });
  app.querySelector('[data-top]').onclick = () => scrollTo({ top: 0, behavior: 'smooth' });
  app.querySelectorAll('[data-sec]').forEach((b) => (b.onclick = () => setSection(b.dataset.sec)));
  app.querySelector('[data-act=fav]')?.addEventListener('click', () => setSection(section === 'fav' ? 'all' : 'fav'));
  app.querySelector('[data-act=share]').onclick = share;
  const sendBtn = app.querySelector('[data-send]');
  if (sendBtn) sendBtn.onclick = async () => {
    if (!favs.size) return toast('Tap the heart on the photos you love first');
    try {
      const r = await api(`/gallery/${token}/picks`, { method: 'POST', body: { ids: [...favs] } });
      sent = true; sendBtn.disabled = true; sendBtn.textContent = sendLabel();
      toast(`Thank you! ${r.picks} favourites sent to ${g.studio}`);
    } catch (ex) { toast(ex.message); }
  };
  app.querySelector('[data-act=download]')?.addEventListener('click', download);
  app.querySelector('[data-act=slideshow]')?.addEventListener('click', () => (list.length ? viewer(list, 0, true) : toast('No photos to show yet')));
  grid.addEventListener('click', (e) => {
    const h = e.target.closest('[data-heart]');
    if (h) { e.stopPropagation(); toggleFav(+h.dataset.heart); return; }
    if (e.target.closest('a')) return;
    const f = e.target.closest('.gal-ph');
    if (f) viewer(list, +f.dataset.i, false);
  });

  // Sticky bar gets a soft background once it reaches the top.
  const onScroll = () => bar.classList.toggle('stuck', bar.getBoundingClientRect().top <= 0.5);
  let rt;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (colCount() !== cols || (layout !== 'masonry' && Math.abs(grid.clientWidth - drawnW) > 8)) draw(); }, 120); };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onResize);
  const offWm = wmDownloads(document.body, wm); // single downloads (tiles and viewer) save the watermarked photo
  // Live: photos sent from the camera appear while the gallery is open (checked every 8 s while visible).
  let lastId = g.photos.reduce((m, p) => Math.max(m, p.id), 0), checking = false;
  const checkNew = async () => {
    if (!grid.isConnected) return cleanup?.(); // left the gallery
    if (checking || document.hidden || document.querySelector('dialog[open]')) return;
    checking = true;
    try {
      const r = await api(`/gallery/${token}/latest`);
      if (r.last > lastId) {
        const fresh = await api('/gallery/' + token);
        const known = new Set(g.photos.map((p) => p.id));
        const added = fresh.photos.filter((p) => !known.has(p.id));
        lastId = r.last;
        if (added.length && (fresh.sections.length !== g.sections.length || !g.photos.length)) { cleanup?.(); return galleryPage(app, token); }
        if (added.length) { g.photos = fresh.photos; draw(); toast(`${added.length} new photo${added.length === 1 ? '' : 's'} just arrived`); }
      }
    } catch { /* offline or access ended: try again later */ } finally { checking = false; }
  };
  const liveTimer = setInterval(checkNew, 8000);
  const onVisible = () => { if (!document.hidden) checkNew(); };
  document.addEventListener('visibilitychange', onVisible);
  cleanup = () => { offWm(); clearInterval(liveTimer); document.removeEventListener('visibilitychange', onVisible); removeEventListener('scroll', onScroll); removeEventListener('resize', onResize); io.disconnect(); cleanup = null; };
  window.addEventListener('popstate', () => cleanup?.(), { once: true });
  draw();

  // Full-screen viewer, also used for the slideshow.
  function viewer(ps, start, autoplay) {
    let i = start, playing = autoplay, timer = 0;
    const d = document.createElement('dialog');
    d.className = 'gal-view-dlg' + (autoplay ? ' show' : '');
    d.innerHTML = `
      <div class="gv-stage"><img class="gv-img a" alt="" /><img class="gv-img b" alt="" /></div>
      <div class="gv-top"><span class="gv-count"></span>
        <div class="gv-acts">
          <button data-v="heart" aria-label="Favourite">${ICON.heart}</button>
          ${g.download ? `<a data-v="dl" aria-label="Download" download>${ICON.down}</a>` : ''}
          <button data-v="share" aria-label="Share">${ICON.share}</button>
          <button data-v="play" aria-label="Play slideshow">${ICON.play}</button>
          <button data-v="close" aria-label="Close">${ICON.x}</button>
        </div></div>
      <button class="gv-nav prev" data-v="prev" aria-label="Previous">${ICON.prev}</button>
      <button class="gv-nav next" data-v="next" aria-label="Next">${ICON.next}</button>
      <div class="gv-progress"><i></i></div>`;
    document.body.append(d);
    d.showModal();
    const imgs = [...d.querySelectorAll('.gv-img')];
    let front = 0;
    const show = (k) => {
      i = (k + ps.length) % ps.length;
      const p = ps[i], nextImg = imgs[1 - front];
      nextImg.onload = () => { nextImg.classList.add('on'); imgs[front].classList.remove('on'); front = 1 - front; };
      if (wm) { // the large photo is shown with the logo drawn in
        const want = p.id; wmBlob(src(p, 'full'), wm).then((bl) => { if (ps[i].id === want) { URL.revokeObjectURL(nextImg.dataset.u || ''); nextImg.dataset.u = nextImg.src = URL.createObjectURL(bl); } }).catch(() => {});
      } else nextImg.src = src(p, 'full');
      d.querySelector('.gv-count').textContent = `${i + 1} / ${ps.length}`;
      const hb = d.querySelector('[data-v=heart]');
      hb.classList.toggle('on', favs.has(p.id)); hb.setAttribute('aria-pressed', favs.has(p.id));
      const a = d.querySelector('[data-v=dl]'); if (a) a.href = dl(p);
      new Image().src = src(ps[(i + 1) % ps.length], 'full');
      if (playing) restart();
    };
    const bar2 = d.querySelector('.gv-progress i');
    const restart = () => {
      clearTimeout(timer);
      bar2.style.transition = 'none'; bar2.style.width = '0';
      requestAnimationFrame(() => requestAnimationFrame(() => { bar2.style.transition = 'width 4.5s linear'; bar2.style.width = '100%'; }));
      timer = setTimeout(() => show(i + 1), 4500);
    };
    const setPlay = (on) => {
      playing = on; d.classList.toggle('playing', on);
      d.querySelector('[data-v=play]').innerHTML = on ? ICON.pause : ICON.play;
      d.querySelector('[data-v=play]').setAttribute('aria-label', on ? 'Pause slideshow' : 'Play slideshow');
      if (on) { restart(); d.requestFullscreen?.().catch(() => {}); } else { clearTimeout(timer); bar2.style.transition = 'none'; bar2.style.width = '0'; }
    };
    const close = () => { clearTimeout(timer); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); d.close(); d.remove(); removeEventListener('keydown', key); };
    const key = (e) => {
      if (e.key === 'ArrowRight') show(i + 1);
      if (e.key === 'ArrowLeft') show(i - 1);
      if (e.key === ' ') { e.preventDefault(); setPlay(!playing); }
    };
    addEventListener('keydown', key);
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) { if (e.target.classList.contains('gv-stage')) close(); return; }
      const v = b.dataset.v;
      if (v === 'close') close();
      if (v === 'prev') show(i - 1);
      if (v === 'next') show(i + 1);
      if (v === 'play') setPlay(!playing);
      if (v === 'share') share(b);
      if (v === 'heart') { const locked = g.client && sent; const on = toggleFav(ps[i].id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); if (!locked) toast(on ? 'Added to favourites' : 'Removed from favourites'); }
    });
    // Swipe on phones.
    let sx = null;
    d.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
    d.addEventListener('touchend', (e) => { if (sx === null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) show(i + (dx < 0 ? 1 : -1)); sx = null; });
    show(i);
    if (autoplay) setPlay(true);
  }
}

// Small pop-up list under a button (share and download choices).
function menu(anchor, items) {
  document.querySelector('.gal-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'gal-menu';
  m.innerHTML = items.map(([l], k) => `<button data-k="${k}">${esc(l)}</button>`).join('');
  (anchor.closest('dialog[open]') || document.body).append(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = `${r.bottom + 8}px`;
  m.style.left = `${Math.max(12, Math.min(innerWidth - m.offsetWidth - 12, r.right - m.offsetWidth))}px`;
  const off = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) { m.remove(); removeEventListener('click', off, true); removeEventListener('scroll', gone); } };
  const gone = () => { m.remove(); removeEventListener('click', off, true); removeEventListener('scroll', gone); };
  m.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { items[+b.dataset.k][1](); gone(); } });
  setTimeout(() => { addEventListener('click', off, true); addEventListener('scroll', gone, { passive: true }); });
}
