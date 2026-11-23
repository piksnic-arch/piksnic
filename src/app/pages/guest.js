// Guest page (/g/CODE): take a selfie, see only the photos you are in, download or share.
import { api, esc, fmtRange, toast } from '../ui.js';
import { gridHtml, lightbox, downloadAll } from '../gallery.js';
import { wmFrom, wmTag, wmDownloads } from '../watermark.js';
import { go } from '../main.js';

let stream = null;
const stopCamera = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };

export async function guestPage(app, code) {
  document.body.className = 'gal gal-ivory guest-gal';
  app.innerHTML = `<main class="center-page"><p class="muted">Opening…</p></main>`;
  let w;
  try { w = await api('/g/' + code); }
  catch (ex) {
    // Not logged in: the guest code is also the event's guest access key (quick sign-up or log in there).
    if (ex.status === 401 || ex.status === 403) return go('/signup?gallery=1', { replace: true });
    app.innerHTML = `<main class="center-page"><h1 class="display">${ex.status === 403 ? 'Private photos' : 'Wedding not found'}</h1><p class="muted">${esc(ex.message)}</p><a class="btn dark" href="/find" data-link>Enter an access key</a></main>`;
    return;
  }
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
          <label class="wm-inv"><input type="checkbox" name="consent" required /> I agree that a face code from my selfie is used to find my photos in this gallery.</label>
          <button class="btn dark lg full" type="submit">Take a selfie</button>
        </form>
        <p class="tiny muted">Your selfie stays on your phone. Only a face code is used to match photos, and only for this wedding. You can delete it any time.</p>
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
        const r = await api(`/g/${code}/search`, { method: 'POST', body: { descriptor, label, name: info?.name, phone: info?.phone, consent: true } });
        searched = true;
        results(r);
      } catch (ex) { msg.textContent = ex.message; snap.disabled = false; }
    };
    snap.addEventListener('click', () => run(video));
    app.querySelector('input[type=file]').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) run(f); });
    app.querySelector('[data-back]').addEventListener('click', () => (searched ? load() : intro()));
  };

  const results = (r) => {
    const src = (p, kind) => `/api/photos/${p.id}/${kind}`;
    const dl = (p) => `/api/photos/${p.id}/full?download=1`;
    const wm = wmFrom(w); // the studio's logo on every photo, if turned on
    const share = `https://wa.me/?text=${encodeURIComponent(`Find your photos from ${w.couple}'s wedding with one selfie: ${location.origin}/g/${code}`)}`;
    const track = (n) => api(`/g/${code}/downloaded`, { method: 'POST', body: { count: n } }).catch(() => {});
    app.innerHTML = `${header}<main class="guest wide">
      <section class="g-results">
        <div class="head-row"><div><h2 class="display">${r.photos.length ? `We found ${r.photos.length} photo${r.photos.length === 1 ? '' : 's'} of you` : 'No photos of you yet'}</h2>
          <p class="muted">${r.people > 1 ? `Showing photos of ${r.people} people. ` : ''}${r.photos.length ? 'Tap a photo to see it large.' : 'The studio may still be uploading. Come back to this page later: we keep looking.'}</p></div>
          <div class="btns">${r.photos.length && w.guest_download ? '<button class="btn dark" data-all>Download all</button>' : ''}<button class="btn ghost" data-add>+ Add family member</button><a class="btn wa" target="_blank" rel="noopener" href="${share}">Share with family</a></div></div>
        <div id="grid">${gridHtml(r.photos, src, (p) => `${wmTag(wm)}${w.guest_download ? `<a class="ph-dl" href="${dl(p)}" download aria-label="Download">↓</a>` : ''}${p.event_name ? `<span class="ph-info">${esc(p.event_name)}</span>` : ''}`)}</div>
        <p class="small">${w.gallery_link ? `<a class="link" href="/p/${w.gallery_link}" data-link>See the full wedding gallery</a> · ` : ''}<button class="link" data-reset>Take a new selfie</button> · <button class="link" data-forget>Delete my selfie</button></p>
      </section></main>`;
    app.querySelectorAll('[data-open]').forEach((img) => img.addEventListener('click', () => {
      lightbox(r.photos, +img.dataset.open, src, (p) => (w.guest_download ? `<a class="btn sm ghost light" href="${dl(p)}" download data-one>Download</a>` : ''), wm);
      document.querySelector('dialog.lightbox').addEventListener('click', (e) => { if (e.target.closest('[data-one]')) track(1); });
      wmDownloads(document.querySelector('dialog.lightbox'), wm);
    }));
    app.querySelectorAll('.ph-dl').forEach((a) => a.addEventListener('click', () => track(1)));
    if (app.querySelector('#grid')) wmDownloads(app.querySelector('#grid'), wm); // single downloads save the watermarked photo
    app.querySelector('[data-all]')?.addEventListener('click', async (e) => {
      const b = e.target;
      if (b.disabled) return;
      b.disabled = true;
      try {
        await downloadAll(r.photos.map(dl), (n, total) => { b.textContent = n < total ? `Preparing ${n}/${total}` : 'Download all'; }, 'my-photos', wm);
        track(r.photos.length); toast('Download ready. Check your Downloads.');
      } catch { toast('The download stopped. Please try again.'); }
      finally { b.disabled = false; b.textContent = 'Download all'; }
    });
    app.querySelector('[data-add]').addEventListener('click', () => selfie(null, 'family'));
    app.querySelector('[data-reset]').addEventListener('click', () => intro());
    app.querySelector('[data-forget]').addEventListener('click', async () => {
      if (!confirm('Delete your selfie and the photos found for you? You can take a new one later.')) return;
      try { await api(`/g/${code}/me`, { method: 'DELETE' }); searched = false; toast('Your selfie has been deleted.'); intro(); }
      catch (ex) { toast(ex.message, 'bad'); }
    });
  };

  const load = async () => {
    try { const r = await api(`/g/${code}/me`); searched = true; results(r); }
    catch { intro(); }
  };
  let searched = false;
  load();
}
