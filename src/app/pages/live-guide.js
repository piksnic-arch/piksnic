// Live Camera Upload (/live-upload): what it does, which cameras work, and how to set them up.
import { landingTop } from './landing.js';
import { CAMERAS, SETUP, TIPS, fillStep } from '../live-cameras.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function liveGuidePage(app, session) {
  const u = session.user;
  const dash = u ? (u.role === 'photographer' ? '/studio' : '/couple') : null;
  document.body.className = 'lx-body lv-body';
  document.title = 'Live Camera Upload · piksnic';
  document.querySelector('link[rel=canonical]')?.setAttribute('href', 'https://www.piksnic.com/live-upload');
  const sample = { host: 'shown in your project’s Live tab', port: 21, ftps: true, user: 'your camera username', pass: 'your camera password' };
  app.innerHTML = `
  <div class="lv-page">
    ${landingTop('live', dash)}
    <header class="lv-hero">
      <p class="lx-eye"><i></i>Included in Pro and Studio</p>
      <h1>Live Camera Upload</h1>
      <p class="lv-lead">Photos travel from your camera to the client gallery while you shoot. Shoot tethered or drop cards into a folder:
        piksnic sends every new photo within seconds, and guests find themselves with a selfie minutes after the moment.</p>
      ${dash ? `<a class="lx-btn light" href="${dash}" data-link>Open your dashboard</a>` : '<a class="lx-btn light" href="/signup?as=photographer" data-link>Start for free</a>'}
    </header>

    <section class="lv-grid">
      <div class="lv-card"><h3>Live camera sync</h3><p>Connect the camera to your laptop by cable or the camera maker’s Wi-Fi app (tethering), or copy cards into a folder. piksnic watches that folder in Chrome or Edge and uploads each new photo within seconds.</p></div>
      <div class="lv-card"><h3>Fast, full quality</h3><p>Sharp 4K copies reach the gallery first; the untouched originals follow for selections and downloads.</p></div>
      <div class="lv-card"><h3>Faces found automatically</h3><p>Every photo is scanned for faces in the background, so the guest selfie search keeps up with the shoot.</p></div>
      <div class="lv-card"><h3>Retries and duplicates</h3><p>Weak signal? Uploads retry by themselves. A photo sent twice is stored once.</p></div>
      <div class="lv-card"><h3>Works with any camera</h3><p>Anything that can save into a folder on your computer: tethering software, the camera maker’s app, or a card reader.</p></div>
      <div class="lv-card"><h3>Same storage, same limits</h3><p>Live photos go into the project like any upload and count towards your plan as usual. No extra charge.</p></div>
    </section>

    <section class="lv-sec" id="how">
      <h2>How to start</h2>
      <ol class="lv-tips">
        <li>On your laptop, open the project in Chrome or Edge → <b>Live</b> → <b>Choose folder and start</b>.</li>
        <li>Pick the folder your tethering software or card reader saves into (subfolders are included).</li>
        <li>Shoot. Each new photo appears in the live feed and the gallery within seconds. Keep the browser open.</li>
      </ol>
    </section>

    <div class="lv-ftp" hidden>
      <section class="lv-grid">
        <div class="lv-card"><h3>Camera to cloud</h3><p>Cameras with built-in FTP send every shot over FTP or secure FTPS, using the venue Wi-Fi or your phone’s hotspot. No laptop needed.</p></div>
        <div class="lv-card"><h3>A private login per camera</h3><p>Each project gets its own camera logins, one per camera or second shooter. Turn one off at any time.</p></div>
      </section>
    <section class="lv-sec" id="setup">
      <h2>Set up your camera</h2>
      <p class="lv-sub">In piksnic, open a project → <b>Live</b> → <b>Add camera login</b>. Then enter the server, username and password in the camera:</p>
      <div class="lv-setup">${SETUP.map((s) => `<div class="lv-card"><h3>${s.brand}</h3><ol>${s.steps.map((t) => `<li>${esc(fillStep(t, sample))}</li>`).join('')}</ol></div>`).join('')}</div>
      <ul class="lv-tips">${TIPS.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <p class="lv-sub">Menu names vary slightly between models and firmware versions. If FTPS asks for a root certificate, load the ISRG Root X1 certificate (from letsencrypt.org) onto the camera, or use FTP.</p>
    </section>

    <section class="lv-sec" id="cameras">
      <h2>Compatible cameras</h2>
      <p class="lv-sub">Cameras with built-in FTP transfer, from the makers’ manuals. Run one test shot before every event.</p>
      <div class="lv-setup">${CAMERAS.map((c) => `<div class="lv-card"><h3>${c.brand} <small>${c.protocols}</small></h3>
        <p>${c.builtIn.map(esc).join(' · ')}</p>
        ${c.accessory.length ? `<p class="lv-muted">With the maker’s wireless or LAN transmitter: ${c.accessory.map(esc).join(' · ')}</p>` : ''}
        ${c.note ? `<p class="lv-muted">${esc(c.note)}</p>` : ''}</div>`).join('')}</div>
      <p class="lv-sub">Any other camera works with live camera sync.</p>
    </section>
    </div>

    <footer class="lx-foot">
      <span>© ${new Date().getFullYear()} <span class="pk-name">piksnic</span></span>
      <a href="/#pricing">Pricing</a><a href="/about" data-link>About us</a><a href="/privacy" data-link>Privacy</a><a href="/terms" data-link>Terms</a>
      <a href="mailto:support@piksnic.com">Contact</a>
    </footer>
  </div>`;
  // Direct camera-to-cloud (FTP) sections only show once the camera server is switched on.
  fetch('/api/live/config').then((r) => r.json()).then((c) => { if (c.ready) app.querySelector('.lv-ftp')?.removeAttribute('hidden'); }).catch(() => {});
}
