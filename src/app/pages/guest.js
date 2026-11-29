// Guest page (/g/CODE): take a selfie, see only the photos you are in, download or share.
import { api, esc, fmtRange, toast } from '../ui.js';
import { gridHtml, lightbox, downloadAll } from '../gallery.js';
import { wmFrom, wmTag, wmDownloads } from '../watermark.js';
import { go } from '../main.js';
import { preparePhoto } from '../faces.js';

let stream = null, leaveSelfie = () => {};
const stopCamera = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };
export function cleanupGuestCamera() { leaveSelfie(); stopCamera(); }
window.addEventListener('pagehide', cleanupGuestCamera);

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
    <div class="gg-text"><p class="gg-eyebrow">${esc(w.studio)}</p><h1>${esc(w.couple)}</h1>${w.start_date || w.city ? `<p class="gg-date">${esc([w.start_date ? fmtRange(w.start_date, w.end_date) : '', w.city].filter(Boolean).join(' · '))}</p>` : ''}</div></header>`;

  const intro = () => {
    cleanupGuestCamera();
    // Event Cloud: guests can add their own photos to the shared gallery.
    const share = w.guest_upload ? `<section class="g-card g-share">
        <h2>Share your photos</h2>
        <p class="muted">Add the photos you took. They join the event gallery, and everyone in them can find them with a selfie.</p>
        <label class="btn ghost lg full" tabindex="0" role="button">Choose photos<input type="file" accept="image/*,.heic,.heif" multiple hidden data-share /></label>
        <p class="tiny muted" data-share-msg role="status" aria-live="polite">Original photos are resized for the gallery. You can share up to 300 a day.</p>
      </section>` : '';
    const bindShare = () => app.querySelector('[data-share]')?.addEventListener('change', async (e) => {
      const files = [...e.target.files], msg = app.querySelector('[data-share-msg]'), label = e.target.closest('label');
      if (!files.length) return;
      label.classList.add('disabled'); e.target.disabled = true;
      let done = 0, failed = 0, last = '';
      for (const f of files) {
        msg.textContent = `Uploading ${done + failed + 1} of ${files.length}…`;
        try {
          const p = await preparePhoto(f);
          const form = new FormData();
          form.append('full', p.full, 'full.jpg'); form.append('thumb', p.thumb, 'thumb.jpg');
          form.append('faces', JSON.stringify(p.faces)); form.append('filename', f.name);
          await api(`/g/${code}/upload`, { method: 'POST', form });
          done++;
        } catch (ex) { failed++; last = ex.message; if (ex.status === 403 || ex.status === 429) break; }
      }
      msg.textContent = done ? `${done} photo${done > 1 ? 's' : ''} shared. Thank you!${failed ? ` ${failed} could not be added: ${last}` : ''}` : `Could not add your photos: ${last}`;
      if (done) toast(`${done} photo${done > 1 ? 's' : ''} added to the gallery`);
      label.classList.remove('disabled'); e.target.disabled = false; e.target.value = '';
    });
    if (!w.guest_search) {
      app.innerHTML = `${header}<main class="guest">${share || `<section class="g-card"><h2>Photo search is paused</h2><p class="muted">The studio has turned off photo search for now. Please check back later.</p></section>`}</main>`;
      bindShare();
      return;
    }
    app.innerHTML = `${header}<main class="guest">
      <section class="g-card">
        <h2>Find your photos</h2>
        <p class="muted">Take a quick selfie. We'll show you only the photos you appear in, out of ${w.photo_count.toLocaleString('en-IN')}.</p>
        <form class="g-form">
          <label class="field"><span>Your name (optional)</span><input name="name" autocomplete="name" /></label>
          <label class="field"><span>Mobile (optional)</span><input name="phone" type="tel" autocomplete="tel" /></label>
          <label class="wm-inv"><input type="checkbox" name="consent" required /> I agree that a face code from my selfie is used to find my photos in this gallery.</label>
          <button class="btn dark lg full" type="submit">Take a selfie</button>
        </form>
        <p class="tiny muted">Your selfie stays on your phone. Only a face code is used to match photos, and only for this event. You can delete it any time.</p>
      </section>${share}</main>`;
    bindShare();
    app.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      selfie(Object.fromEntries(new FormData(e.target)), 'me');
    });
  };

  const selfie = (info, label) => {
    cleanupGuestCamera();
    let active = true, busy = false, starting = false, attempt = 0;
    leaveSelfie = () => { active = false; attempt++; stopCamera(); };
    app.innerHTML = `${header}<main class="guest">
      <section class="g-card">
        <h2>${label === 'me' ? 'Look at the camera' : 'Add a family member'}</h2>
        <div class="cam"><video playsinline muted autoplay></video><div class="cam-ring"></div></div>
        <p class="cam-msg muted" role="status" aria-live="polite">Starting camera…</p>
        <div class="btns col">
          <button class="btn dark lg full" data-snap disabled>Capture and find my photos</button>
          <button class="btn ghost full" data-camera>Retry camera</button>
          <label class="btn ghost full" tabindex="0" role="button">Upload a photo instead<input type="file" accept="image/*,.heic,.heif" hidden /></label>
          ${window.top !== window.self ? `<a class="btn ghost full" href="${esc(location.href)}" target="_blank" rel="noopener">Open in browser for camera access</a>` : ''}
          <button class="link" data-back>Back</button>
        </div>
      </section></main>`;
    const video = app.querySelector('video'), msg = app.querySelector('.cam-msg'), snap = app.querySelector('[data-snap]');
    const retry = app.querySelector('[data-camera]'), input = app.querySelector('input[type=file]');
    const cameraBox = app.querySelector('.cam');
    const canCapture = () => !!stream && video.readyState >= 2 && video.videoWidth > 0;
    const controls = () => { snap.disabled = busy || !canCapture(); retry.disabled = busy || starting; input.disabled = busy; };
    const startCamera = async () => {
      if (starting || busy || !active) return;
      starting = true; stopCamera(); const mine = ++attempt;
      msg.textContent = 'Allow camera access when your browser asks. You can also upload a photo below.';
      controls();
      let timer;
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera needs a secure browser page. Open this link in Safari or Chrome, or upload a photo below.');
        const policy = document.permissionsPolicy || document.featurePolicy;
        if (policy?.allowsFeature && !policy.allowsFeature('camera')) throw new Error('Camera is blocked inside this preview or app. Open the link in your browser, or upload a photo below.');
        const pending = navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 } }, audio: false });
        pending.then(s => { if (!active || mine !== attempt) s.getTracks().forEach(t => t.stop()); }).catch(() => {});
        const acquired = await Promise.race([pending, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Camera permission is still waiting. Allow it in your browser, retry, or upload a photo below.')), 15000); })]);
        clearTimeout(timer);
        if (!active || mine !== attempt) { acquired.getTracks().forEach(t => t.stop()); return; }
        stream = acquired; video.srcObject = acquired; cameraBox.hidden = false;
        await video.play();
        if (video.readyState < 2) await new Promise((resolve, reject) => {
          const ready = () => { clearTimeout(wait); video.removeEventListener('loadeddata', ready); resolve(); };
          const wait = setTimeout(() => { video.removeEventListener('loadeddata', ready); reject(new Error('Camera did not provide an image. Retry camera or upload a photo.')); }, 8000);
          video.addEventListener('loadeddata', ready, { once: true });
        });
        if (!active || mine !== attempt) return;
        msg.textContent = 'Keep your face inside the circle, in good light. Then tap Capture and find my photos.';
      } catch (ex) {
        if (!active || mine !== attempt) return;
        attempt++; stopCamera(); cameraBox.hidden = true;
        const messages = { NotAllowedError: 'Camera access was denied. Allow Camera in your browser’s site settings and retry, or upload a photo below.', NotFoundError: 'No camera was found. Upload a clear photo of your face below.', NotReadableError: 'Your camera is busy in another app. Close that app and retry, or upload a photo below.' };
        msg.textContent = messages[ex.name] || ex.message;
      } finally { clearTimeout(timer); if (active) { starting = false; controls(); } }
    };
    const run = async (source) => {
      if (busy || !active) return;
      busy = true; controls();
      msg.textContent = 'Reading your face… The first search may take a moment while face recognition loads.';
      try {
        // Freeze the captured frame; never analyse a moving video after navigation.
        if (source === video) {
          if (!canCapture()) throw new Error('The camera is not ready. Retry camera or upload a photo.');
          const frame = document.createElement('canvas'); frame.width = video.videoWidth; frame.height = video.videoHeight;
          frame.getContext('2d').drawImage(video, 0, 0); source = frame;
        }
        const { selfieDescriptor } = await import('../faces.js');
        const descriptor = await selfieDescriptor(source);
        if (!active) return;
        if (!descriptor) { msg.textContent = "We couldn't see a face clearly. Face the light, move closer and try again, or upload a clear portrait."; return; }
        msg.textContent = 'Finding matching photos in this gallery…';
        const r = await api(`/g/${code}/search`, { method: 'POST', body: { descriptor, label, replace: label === 'me', name: info?.name, phone: info?.phone, consent: true } });
        if (!active) return;
        cleanupGuestCamera(); searched = true; results(r);
      } catch (ex) { if (active) msg.textContent = ex.message; }
      finally { if (active) { busy = false; controls(); input.value = ''; } }
    };
    snap.addEventListener('click', () => run(video));
    retry.addEventListener('click', startCamera);
    input.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) run(f); });
    input.parentElement.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!busy) input.click(); } });
    app.querySelector('[data-back]').addEventListener('click', () => { cleanupGuestCamera(); searched ? load() : intro(); });
    startCamera();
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
          <p class="muted">${r.people > 1 ? `Showing photos of ${r.people} people. ` : ''}${r.photos.length ? 'Tap a photo to see it large.' : 'Check back after the studio adds more photos.'}</p></div>
          <div class="btns">${r.photos.length && w.guest_download ? '<button class="btn dark" data-all>Download all</button>' : ''}<button class="btn ghost" data-add>+ Add family member</button><a class="btn wa" target="_blank" rel="noopener" href="${share}">Share with family</a></div></div>
        <div id="grid">${gridHtml(r.photos, src, (p) => `${wmTag(wm)}${w.guest_download ? `<a class="ph-dl" href="${dl(p)}" download aria-label="Download">↓</a>` : ''}${p.event_name ? `<span class="ph-info">${esc(p.event_name)}</span>` : ''}`)}</div>
        <p class="small">${w.gallery_link ? `<a class="link" href="/p/${w.gallery_link}" data-link>View the gallery</a> · ` : ''}<button class="link" data-reset>Take a new selfie</button> · <button class="link" data-forget>Delete my face code</button></p>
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
      if (!confirm('Delete your face codes and search results? Gallery photos will not be deleted. You can search again with a new selfie.')) return;
      try { await api(`/g/${code}/me`, { method: 'DELETE' }); searched = false; toast('Your face codes and search results have been deleted.'); intro(); }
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
