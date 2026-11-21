// Public pages: the landing page with "Get started", and "Find your wedding photos" for guests.
import { api, toast, logoHtml } from '../ui.js';
import { go, loadSession } from '../main.js';

export function landing(app, session) {
  const u = session.user;
  const dash = u ? (u.role === 'photographer' ? '/studio' : '/couple') : null;
  document.body.className = 'lx-body';
  const I = {
    gallery: '<path d="M4 5h16v14H4z"/><path d="M4 15l4.5-4.5 4 4 2.5-2.5L20 17"/><circle cx="15.5" cy="9" r="1.4"/>',
    face: '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3"/><circle cx="12" cy="10.5" r="2.6"/><path d="M7.8 16.5a4.6 4.6 0 0 1 8.4 0"/>',
    qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2"/>',
    heart: '<path d="M12 19.5s-7-4.3-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.2c0 5-7 9.3-7 9.3z"/>',
    chat: '<path d="M5 18.5l1.2-3.4A7 7 0 1 1 9 18z"/>',
    zip: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14"/>',
    folder: '<path d="M4 7a1 1 0 0 1 1-1h4.5l2 2H19a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M8.5 13.5l2 2 4-4"/>',
  };
  const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
  const chip = (k, label, x, y, side) => `<span class="lx-chip ${side}" style="--x:${x}px;--y:${y}px">${ic(k)}${label}</span>`;
  const cell = (k, h, t) => `<div class="lx-cell"><i class="d tl"></i><i class="d tr"></i><i class="d bl"></i><i class="d br"></i>${ic(k)}<h3>${h}</h3><p>${t}</p></div>`;
  const plan = (h, price, per, t, on) => `<div class="lx-cell lx-plan ${on ? 'on' : ''}"><i class="d tl"></i><i class="d tr"></i><i class="d bl"></i><i class="d br"></i><h3>${h}</h3><p class="lx-price">${price}<small>${per}</small></p><p>${t}</p></div>`;
  app.innerHTML = `
  <div class="lx-bg" aria-hidden="true"></div>
  <div class="lx-window">
    <section class="lx-hero">
      <header class="lx-top">
        <a class="lx-brand" href="/" data-link aria-label="piksnic home">${logoHtml()}</a>
        <nav class="lx-nav" aria-label="Menu">
          <a href="/" data-link class="on">Home</a><a href="#features">Features</a><a href="#pricing">Pricing</a><a href="/find" data-link>Find photos</a>
          ${dash ? `<a class="lx-cta" href="${dash}" data-link>Open dashboard</a>` : `<a href="/login" data-link>Log in</a><a class="lx-cta" href="/signup" data-link>Get started</a>`}
        </nav>
      </header>
      <div class="lx-head">
        <p class="lx-eye"><i></i>piksnic</p>
        <h1>Your photos, delivered<br>beautifully. Every time.</h1>
        <p class="lx-lead">Upload a shoot once. Share a gallery your clients love, collect their favourites,
          and let every guest find their own photos with one selfie.</p>
        <div class="lx-btns">
          <a class="lx-btn light" href="/signup" data-link>Start for free</a>
          <button class="lx-btn glass" data-demo><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>Try the demo</button>
        </div>
      </div>
      <div class="lx-map">
        <svg class="lx-lines" viewBox="0 0 760 300" aria-hidden="true">
          <path d="M218 46H262Q284 46 284 68V128Q284 150 306 150"/><path d="M238 150H306"/><path d="M226 254H262Q284 254 284 232V172Q284 150 306 150"/>
          <path d="M542 46H498Q476 46 476 68V128Q476 150 454 150"/><path d="M522 150H454"/><path d="M534 254H498Q476 254 476 232V172Q476 150 454 150"/>
        </svg>
        <div class="lx-logo">${logoHtml()}</div>
        ${chip('gallery', 'Client galleries', 218, 46, 'l')}${chip('face', 'Selfie search', 238, 150, 'l')}${chip('qr', 'QR for guests', 226, 254, 'l')}
        ${chip('heart', 'Favourites', 542, 46, 'r')}${chip('chat', 'WhatsApp sharing', 522, 150, 'r')}${chip('zip', 'One-click downloads', 534, 254, 'r')}
      </div>
    </section>

    <section class="lx-paper" id="features">
      <p class="lx-eye dark"><i></i>One platform</p>
      <h2>One calm place. Every shoot delivered.</h2>
      <p class="lx-sub">Weddings, portraits, events, families and brands. piksnic brings your projects, galleries,
        client picks and guest photos together, so delivering feels as good as shooting.</p>
      <div class="lx-grid">
        ${cell('folder', 'Projects &amp; tasks', 'Every shoot with its dates, client, photos, editing progress and to-dos in one view.')}
        ${cell('gallery', 'Client galleries', 'Elegant, Pixieset-style galleries with your name on them. Choose the cover, fonts and colours.')}
        ${cell('heart', 'Picks &amp; downloads', 'Clients heart their favourites and send them to you. Everyone downloads in one tap.')}
        ${cell('face', 'Guest selfie search', 'Guests scan a QR code, take a selfie and see only the photos they are in.')}
      </div>

      <div class="lx-pricing" id="pricing">
        <p class="lx-eye dark"><i></i>Pricing</p>
        <h2>Simple pricing in rupees.</h2>
        <div class="lx-grid three">
          ${plan('Starter', '₹0', '', '2 projects, 2,000 photos. Free forever.')}
          ${plan('Studio', '₹4,990', '/year', 'Unlimited projects, 1,00,000 photos, guest selfie search.', true)}
          ${plan('Pro', '₹12,990', '/year', '5,00,000 photos, team logins, your own branding.')}
        </div>
        <a class="lx-btn dark" href="/signup" data-link>Get started free</a>
      </div>

      <footer class="lx-foot">
        <span>© ${new Date().getFullYear()} piksnic</span>
        <a href="/find" data-link>Guest? Find your photos</a>
        <a href="/login" data-link>Log in</a>
        <span class="muted">Photos: Wikimedia Commons (CC0 / CC BY-SA)</span>
      </footer>
    </section>
  </div>`;

  app.querySelector('[data-demo]').addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Setting up…';
    try {
      await api('/demo', { method: 'POST' });
      await loadSession();
      toast('Welcome! This is a demo studio with sample weddings.');
      go('/studio');
    } catch (ex) { toast(ex.message, 'bad'); e.target.disabled = false; e.target.textContent = 'Try the demo'; }
  });
}

export function findWedding(app) {
  app.innerHTML = `
  <main class="center-page">
    <a class="wordmark" href="/" data-link aria-label="piksnic home">${logoHtml()}</a>
    <h1 class="display">Find your wedding photos</h1>
    <p class="muted">Enter the wedding code from the QR card or the link you were sent.</p>
    <form class="code-form">
      <input name="code" placeholder="e.g. K7M2QX" maxlength="12" autocomplete="off" required aria-label="Wedding code" />
      <button class="btn dark lg">Continue</button>
    </form>
    <p class="form-error" role="alert"></p>
  </main>`;
  const f = app.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = f.code.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const err = app.querySelector('.form-error');
    if (!code) return;
    try { await api('/g/' + code); go('/g/' + code); }
    catch (ex) { err.textContent = ex.message; }
  });
}
