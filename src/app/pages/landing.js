// Public pages: the landing page with "Get started", and "Find your wedding photos" for guests.
import { api, toast, logoHtml } from '../ui.js';
import { go, loadSession } from '../main.js';

export function landing(app, session) {
  const u = session.user;
  const dash = u ? (u.role === 'photographer' ? '/studio' : '/couple') : null;
  app.innerHTML = `
  <div class="land-bg" aria-hidden="true"></div>
  <header class="site-top glassy">
    <a class="wordmark" href="/" data-link aria-label="piksnic home">${logoHtml()}</a>
    <nav class="site-links">
      <a href="#how">How it works</a><a href="#pricing">Pricing</a><a href="/find" data-link>Find my photos</a>
    </nav>
    <div class="site-actions">
      ${dash ? `<a class="btn dark" href="${dash}" data-link>Open dashboard</a>` : `<a class="btn ghost" href="/login" data-link>Log in</a><a class="btn dark" href="/signup" data-link>Get started</a>`}
    </div>
  </header>

  <main class="landing">
    <section class="hero">
      <div class="hero-text glassy">
        <p class="eyebrow">For Indian wedding photographers</p>
        <h1 class="display">Every wedding, shoot, edit and payment in one calm place.</h1>
        <p class="lead">Plan every function and your crew, share photos with the couple, let them pick favourites,
          and let every guest find their own photos with one selfie.</p>
        <div class="hero-cta">
          <a class="btn dark lg" href="/signup" data-link>Get started free</a>
          <button class="btn ghost lg" data-demo>Try the demo</button>
        </div>
        <p class="small muted">No card needed. Takes one minute.</p>
      </div>
      <div class="hero-art">
        <img src="/photos/couple.jpg" alt="Bride and groom" class="a1" />
        <img src="/photos/mehndi-pair.jpg" alt="Mehndi hands" class="a2" />
        <img src="/photos/bride-veil.jpg" alt="Bride in a red veil" class="a3" />
      </div>
    </section>

    <section class="how" id="how">
      <div class="how-col glassy">
        <span class="num">01</span><h3>You, the photographer</h3>
        <p>Add a wedding with all its functions, give each shoot a crew, track editing tasks and payments due. Upload photos once.</p>
      </div>
      <div class="how-col glassy">
        <span class="num">02</span><h3>The couple</h3>
        <p>They get their own login: their schedule, every photo, a heart to pick album favourites, and payments by UPI.</p>
      </div>
      <div class="how-col glassy">
        <span class="num">03</span><h3>The guests</h3>
        <p>Scan the QR code at the venue, take a selfie, and see only the photos they appear in. Download or share on WhatsApp.</p>
      </div>
    </section>

    <section class="pricing" id="pricing">
      <h2 class="display">Simple pricing in rupees</h2>
      <div class="plans">
        <div class="plan glassy"><h4>Starter</h4><p class="price">₹0</p><p class="muted">2 weddings, 2,000 photos</p></div>
        <div class="plan on"><h4>Studio</h4><p class="price">₹4,990<small>/year</small></p><p class="muted">Unlimited weddings, 1,00,000 photos, guest selfie search</p></div>
        <div class="plan glassy"><h4>Pro</h4><p class="price">₹12,990<small>/year</small></p><p class="muted">5,00,000 photos, team logins, your own branding</p></div>
      </div>
      <a class="btn dark lg" href="/signup" data-link>Get started free</a>
    </section>

    <footer class="site-foot">
      <span>© ${new Date().getFullYear()} piksnic</span>
      <a href="/find" data-link>Guest? Find your photos</a>
      <a href="/prototype.html">Design prototype</a>
      <span class="muted">Sample photos: Wikimedia Commons (CC BY-SA)</span>
    </footer>
  </main>`;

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
