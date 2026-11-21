// Guest page (/g/CODE): take a selfie, see only the photos you are in, download or share.
import { api, esc, fmtRange, toast } from '../ui.js';
import { gridHtml, lightbox, downloadAll } from '../gallery.js';

const KEY = (code) => 'guest-pass-' + code;
let stream = null;
const stopCamera = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };

export async function guestPage(app, code) {
  document.body.className = 'gal gal-ivory guest-gal';
  app.innerHTML = `<main class="center-page"><p class="muted">Opening…</p></main>`;
  let w;
  try { w = await api('/g/' + code); }
  catch (ex) {
    app.innerHTML = `<main class="center-page"><h1 class="display">Wedding not found</h1><p class="muted">${esc(ex.message)}</p><a class="btn dark" href="/find" data-link>Enter a code</a></main>`;
    return;
  }
  const token = localStorage.getItem(KEY(code));
  const header = `<header class="gg-hero ${w.has_cover ? '' : 'plain'}">${w.has_cover ? `<img src="/api/g/${code}/cover" alt="" />` : ''}<div class="gg-shade"></div>
    <div class="gg-text"><p class="gg-eyebrow">${esc(w.studio)}</p><h1>${esc(w.couple)}</h1><p class="gg-date">${fmtRange(w.start_date, w.end_date)}${w.city ? ' · ' + esc(w.city) : ''}</p></div></header>`;

  const intro = () => {
    stopCamera();
    if (!w.guest_search) {
      app.innerHTML = `${header}<main class="guest"><section class="g-card"><h2>Photo search is paused</h2><p class="muted">The studio has turned off photo search for now. Please check back later.</p></section></main>`;
      return;
    }
    app.innerHTML = `${header}<main class="guest">
      <section class="g-card">
        <h2>Find your photos</h2>
        <p class="muted">Take a quick selfie. We'll show you only the photos you appear in, out of ${w.photo_count.toLocaleString('en-IN')}.</p>
        <form class="g-form">
          <label class="field"><span>Your name (optional)</span><input name="name" autocomplete="name" /></label>
          <label class="field"><span>Mobile (optional, so the couple can send you more)</span><input name="phone" type="tel" autocomplete="tel" /></label>
          <button class="btn dark lg full" type="submit">Take a selfie</button>
        </form>
        <p class="tiny muted">Your selfie stays on your phone. Only a face code is used to match photos, and only for this wedding.</p>
      </section></main>`;
    app.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      selfie(Object.fromEntries(new FormData(e.target)), 'me');
    });
  };

  const selfie = (info, label) => {
    app.innerHTML = `${header}<main class="guest">
      <section class="g-card">
        <h2>${label === 'me' ? 'Look at the camera' : 'Add a family member'}</h2>
        <div class="cam"><video playsinline muted autoplay></video><div class="cam-ring"></div></div>
        <p class="cam-msg muted">Starting camera…</p>
        <div class="btns col">
          <button class="btn dark lg full" data-snap disabled>Capture</button>
          <label class="btn ghost full">Upload a photo instead<input type="file" accept="image/*" capture="user" hidden /></label>
          <button class="link" data-back>Back</button>
        </div>
      </section></main>`;
    const video = app.querySelector('video'), msg = app.querySelector('.cam-msg'), snap = app.querySelector('[data-snap]');
    import('../faces.js').then((m) => m.loadFaces()).catch(() => {}); // warm up while the camera starts
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 } }, audio: false });
        video.srcObject = stream; msg.textContent = 'Keep your face inside the circle, in good light.'; snap.disabled = false;
      } catch { msg.textContent = 'Camera not available. Upload a clear photo of your face instead.'; app.querySelector('.cam').hidden = true; }
    })();
    const run = async (source) => {
      msg.textContent = 'Looking for you in the photos…'; snap.disabled = true;
      try {
        const { selfieDescriptor } = await import('../faces.js');
        const descriptor = await selfieDescriptor(source);
        if (!descriptor) { msg.textContent = "We couldn't see a face clearly. Try again facing the light."; snap.disabled = false; return; }
        stopCamera();
        const r = await api(`/g/${code}/search`, { method: 'POST', body: { descriptor, token: localStorage.getItem(KEY(code)) || '', label, name: info?.name, phone: info?.phone } });
        localStorage.setItem(KEY(code), r.token);
        results(r);
      } catch (ex) { msg.textContent = ex.message; snap.disabled = false; }
    };
    snap.addEventListener('click', () => run(video));
    app.querySelector('input[type=file]').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) run(f); });
    app.querySelector('[data-back]').addEventListener('click', () => (localStorage.getItem(KEY(code)) ? load() : intro()));
  };

  const results = (r) => {
    const t = localStorage.getItem(KEY(code));
    const src = (p, kind) => `/api/photos/${p.id}/${kind}?gt=${t}`;
    const dl = (p) => `/api/photos/${p.id}/full?gt=${t}&download=1`;
    const share = `https://wa.me/?text=${encodeURIComponent(`Find your photos from ${w.couple}'s wedding with one selfie: ${location.origin}/g/${code}`)}`;
    const track = (n) => api(`/g/${code}/downloaded`, { method: 'POST', body: { count: n }, headers: { 'x-guest-token': t } }).catch(() => {});
    app.innerHTML = `${header}<main class="guest wide">
      <section class="g-results">
        <div class="head-row"><div><h2 class="display">${r.photos.length ? `We found ${r.photos.length} photo${r.photos.length === 1 ? '' : 's'} of you` : 'No photos of you yet'}</h2>
          <p class="muted">${r.people > 1 ? `Showing photos of ${r.people} people. ` : ''}${r.photos.length ? 'Tap a photo to see it large.' : 'The studio may still be uploading. Come back to this page later: we keep looking.'}</p></div>
          <div class="btns">${r.photos.length && w.guest_download ? '<button class="btn dark" data-all>Download all</button>' : ''}<button class="btn ghost" data-add>+ Add family member</button><a class="btn wa" target="_blank" rel="noopener" href="${share}">Share with family</a></div></div>
        <div id="grid">${gridHtml(r.photos, src, (p) => `${w.guest_download ? `<a class="ph-dl" href="${dl(p)}" download aria-label="Download">↓</a>` : ''}${p.event_name ? `<span class="ph-info">${esc(p.event_name)}</span>` : ''}`)}</div>
        <p class="small">${w.gallery_link ? `<a class="link" href="/p/${w.gallery_link}" data-link>See the full wedding gallery</a> · ` : ''}<button class="link" data-reset>Not you? Start again</button></p>
      </section></main>`;
    app.querySelectorAll('[data-open]').forEach((img) => img.addEventListener('click', () => {
      lightbox(r.photos, +img.dataset.open, src, (p) => (w.guest_download ? `<a class="btn sm ghost light" href="${dl(p)}" download data-one>Download</a>` : ''));
      document.querySelector('dialog.lightbox').addEventListener('click', (e) => { if (e.target.closest('[data-one]')) track(1); });
    }));
    app.querySelectorAll('.ph-dl').forEach((a) => a.addEventListener('click', () => track(1)));
    app.querySelector('[data-all]')?.addEventListener('click', async (e) => {
      const b = e.target;
      if (b.disabled) return;
      b.disabled = true;
      try {
        await downloadAll(r.photos.map(dl), (n, total) => { b.textContent = n < total ? `Preparing ${n}/${total}` : 'Download all'; }, 'my-photos');
        track(r.photos.length); toast('Download ready. Check your Downloads.');
      } catch { toast('The download stopped. Please try again.'); }
      finally { b.disabled = false; b.textContent = 'Download all'; }
    });
    app.querySelector('[data-add]').addEventListener('click', () => selfie(null, 'family'));
    app.querySelector('[data-reset]').addEventListener('click', () => { localStorage.removeItem(KEY(code)); intro(); });
  };

  const load = async () => {
    try { results(await api(`/g/${code}/me`, { headers: { 'x-guest-token': localStorage.getItem(KEY(code)) } })); }
    catch { localStorage.removeItem(KEY(code)); intro(); }
  };
  if (token) load(); else intro();
}
