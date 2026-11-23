// Public pages: the landing page with "Get started", and "Find your wedding photos" for guests.
import { api, toast, logoHtml, modal } from '../ui.js';
import { go, loadSession } from '../main.js';
import { FREE, PAID, ENTERPRISE } from '../plans.js';

// Sample testimonials (placeholders until real customer quotes are in)
const REVIEWS = [
  { i: 'RM', c: 'a1', n: 'Rohit Mehta', w: 'Weddings, Jaipur', s: 5, q: 'I share one QR code at the reception and every guest finds their own photos. No more evenings spent on WhatsApp.' },
  { i: 'SI', c: 'a2', n: 'Sneha Iyer', w: 'Portraits, Bengaluru', s: 5, q: 'The gallery looks clean and expensive. Clients heart their favourites and I get the list straight away.' },
  { i: 'AK', c: 'a3', n: 'Arjun Kapoor', w: 'Events, Mumbai', s: 5, q: 'At a 300-person offsite, face recognition picked people out even in group shots. The organisers were surprised.' },
  { i: 'NV', c: 'a4', n: 'Nikita Verma', w: 'Families, Pune', s: 4, q: 'Simple enough that my parents can use it. I’d love a few more cover layouts, but sharing just works.' },
  { i: 'KD', c: 'a5', n: 'Karan Desai', w: 'Studio, Ahmedabad', s: 5, q: 'Tasks, editing progress and client picks in one place. Our team finally stopped asking what’s pending.' },
];

// shared: opened from a shared gallery link without access yet: same page, one "Start Here" button → "Who are you?".
export function landing(app, session, shared = false) {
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
    cloud: '<path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.4 9.1 4.7 4.7 0 0 0 7 18.5z"/><path d="M12 16v-5M9.8 13l2.2-2.2 2.2 2.2"/>',
    ai: '<path d="M12 3.5l1.6 4.4 4.4 1.6-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6zM18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z"/>',
    share: '<circle cx="6.5" cy="12" r="2.3"/><circle cx="17.5" cy="6.5" r="2.3"/><circle cx="17.5" cy="17.5" r="2.3"/><path d="M8.6 11l6.8-3.4M8.6 13l6.8 3.4"/>',
    cal: '<path d="M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 4v4M15.5 4v4"/><path d="M9 14.5l2 2 4-4"/>',
    bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    chip: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"/>',
    brand: '<path d="M12 4a8 8 0 0 0 0 16c1.2 0 1.6-.8 1.6-1.6 0-1.1-.9-1.4-.9-2.4 0-.9.7-1.5 1.6-1.5H16a4 4 0 0 0 4-4C20 7.1 16.4 4 12 4z"/><circle cx="8" cy="11" r="1.1"/><circle cx="10.5" cy="7.8" r="1.1"/><circle cx="14.5" cy="7.8" r="1.1"/>',
    folder: '<path d="M4 7a1 1 0 0 1 1-1h4.5l2 2H19a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M8.5 13.5l2 2 4-4"/>',
  };
  const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
  const chip = (k, label, x, y, side) => `<span class="lx-chip ${side}" style="--x:${x}px;--y:${y}px">${ic(k)}${label}</span>`;
  const cell = (k, h, t) => `<div class="lx-cell"><i class="d tl"></i><i class="d tr"></i><i class="d bl"></i><i class="d br"></i>${ic(k)}<h3>${h}</h3><p>${t}</p></div>`;
  const inr = (n) => n.toLocaleString('en-IN');
  const corners = '<i class="d tl"></i><i class="d tr"></i><i class="d bl"></i><i class="d br"></i>';
  const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
  const feat = ([t, soon]) => `<li${soon ? ' class="soon"' : ''}>${tick}<span>${t}${soon ? ' <em>Coming soon</em>' : ''}</span></li>`;
  // Each paid card carries both billing periods; the Monthly / Yearly toggle swaps them.
  const billOf = (p, b) => ({ price: `₹${inr(p[b].price)}`, per: b === 'monthly' ? '/month' : '/year', billed: b === 'monthly' ? 'Billed monthly' : 'Billed annually',
    stored: inr(p[b].stored), uploads: inr(p[b].uploads), period: b === 'monthly' ? 'month' : 'year' });
  const paid = (p) => { const m = billOf(p, 'monthly'), y = billOf(p, 'yearly');
    return `<div class="lx-cell lx-plan lx-card ${p.popular ? 'on' : ''}" data-plan="${p.id}" data-m='${JSON.stringify(m)}' data-y='${JSON.stringify(y)}'>${corners}
      <h3>${p.name}${p.popular ? '<span class="lx-pop">Most popular</span>' : ''}</h3><p class="lx-desc">${p.desc}</p>
      <p class="lx-price"><span data-v="price">${m.price}</span><small><span data-v="per">${m.per}</span> + GST</small></p><p class="lx-billed" data-v="billed">${m.billed}</p>
      <p class="lx-lim"><b>Store up to <span data-v="stored">${m.stored}</span> photos</b><span>Upload and reuse up to <span data-v="uploads">${m.uploads}</span> photos a <span data-v="period">${m.period}</span></span></p>
      <ul class="lx-feat">${p.features.map(feat).join('')}</ul>
      <a class="lx-btn ${p.popular ? 'dark' : 'glass'}" href="/signup?as=photographer" data-link>${p.cta}</a></div>`; };
  app.innerHTML = `
  <div class="lx-bg" aria-hidden="true"></div>
  <section class="lx-hero">
    <header class="lx-top">
      <a class="lx-brand" href="/" data-link aria-label="piksnic home">${logoHtml()}</a>
      <nav class="lx-nav" aria-label="Menu">
        <a href="/" data-link class="on">Home</a><a href="#features">Features</a><a href="#pricing">Pricing</a><a href="/find" data-link>Find photos</a>
        ${dash ? `<a class="lx-cta" href="${dash}" data-link>Open dashboard</a>` : `<a href="/login" data-link>Log in</a><a class="lx-cta" href="/signup" data-link>Get started</a>`}
      </nav>
    </header>
    <div class="lx-head">
      <p class="lx-eye"><i></i>The photo platform for everyone</p>
      <h1>Store, share and deliver<br>every photo, beautifully.</h1>
      <p class="lx-lead">Cloud photo storage, stunning client galleries, face recognition and event management.
        Everything you need, in one calm place.</p>
      <div class="lx-btns">
        ${shared ? `<a class="lx-btn light" href="/signup?gallery=1" data-link>Start Here</a>` : `<a class="lx-btn light" href="/signup" data-link>Start for free</a>
        <button class="lx-btn glass" data-demo><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>Try the demo</button>`}
      </div>
    </div>
    <div class="lx-map">
      <svg class="lx-lines" viewBox="0 0 760 300" aria-hidden="true">
        <path d="M240 20H256Q270 20 270 34V266Q270 280 256 280H240"/><path d="M222 85H270M214 150H292M222 215H270"/>
        <path d="M520 20H504Q490 20 490 34V266Q490 280 504 280H520"/><path d="M538 85H490M546 150H468M538 215H490"/>
      </svg>
      <img class="lx-logo" src="/piksnic-logo-white.png" alt="piksnic" width="162" height="164" />
      ${chip('cloud', 'Cloud photo storage', 240, 20, 'l')}${chip('face', 'Face recognition', 222, 85, 'l')}${chip('brand', 'Custom branding', 214, 150, 'l')}${chip('chip', 'AI powered', 222, 215, 'l')}${chip('qr', 'QR sharing', 240, 280, 'l')}
      ${chip('bell', 'Automated reminders', 520, 20, 'r')}${chip('heart', 'Favourites & picks', 538, 85, 'r')}${chip('gallery', 'Client galleries', 546, 150, 'r')}${chip('cal', 'Event management', 538, 215, 'r')}${chip('share', 'Photo sharing', 520, 280, 'r')}
    </div>
    <a class="lx-scroll" href="#features" aria-label="See features"><span></span></a>
  </section>

  <section class="lx-paper" id="features">
    <p class="lx-eye"><i></i>Everything in one place</p>
    <h2>One platform. Every shoot, delivered.</h2>
    <p class="lx-sub">Weddings, portraits, events, families and brands. Upload once, and <span class="pk-name">piksnic</span> stores, organises,
      shares and finds every photo for you, your clients and their guests.</p>
    <div class="lx-grid">
      ${cell('cloud', 'Cloud photo storage', 'Every shoot safely stored online in full quality. Upload from anywhere, find any photo in seconds.')}
      ${cell('face', 'Face recognition', '<span class="pk-name">piksnic</span> recognises faces in every photo automatically, so everyone quickly finds the photos they are in.')}
      ${cell('gallery', 'Beautiful galleries', 'Elegant client galleries with your studio name. Choose the cover, fonts, colours and layout.')}
      ${cell('share', 'Photo sharing', 'Share by private link, WhatsApp or a QR code at the venue. Clients and guests download in one tap.')}
      ${cell('cal', 'Event management', 'Every project with its dates, client, tasks, editing progress and calendar, in one view.')}
      ${cell('heart', 'Favourites &amp; picks', 'Clients heart their favourite photos and send them to you for the album, straight from the gallery.')}
      ${cell('bell', 'Automated reminders', 'Timely nudges for shoots, tasks and deadlines, and gentle reminders for clients to pick their favourites.')}
      ${cell('chip', 'AI powered', 'Smart face matching and organising do the slow work for you, so you spend your time shooting, not sorting.')}
    </div>

    <div class="lx-pricing" id="pricing">
      <p class="lx-eye"><i></i>Pricing</p>
      <h2>Everything your photography business needs. One simple plan.</h2>
      <p class="lx-sub">Store your photos, find faces with AI, deliver beautiful galleries, and manage your photography business effortlessly.</p>
      <div class="lx-bill" role="group" aria-label="Billing period"><button type="button" class="on" data-bill="m" aria-pressed="true">Monthly</button><button type="button" data-bill="y" aria-pressed="false">Yearly</button></div>
      <div class="lx-grid three lx-cards">${PAID.map(paid).join('')}</div>
      <div class="lx-rows">
        <div class="lx-row" data-plan="enterprise">${corners}<div><h3>${ENTERPRISE.name}</h3><p class="lx-row-price">Custom pricing</p></div>
          <ul class="lx-feat two">${ENTERPRISE.features.map((t) => feat([t])).join('')}</ul>
          <button type="button" class="lx-btn light" data-sales>Contact Sales</button></div>
        <div class="lx-row" data-plan="free">${corners}<div><h3>${FREE.name}</h3><p class="lx-row-price">₹0 <small>forever</small></p></div>
          <div><p class="lx-lim"><b>Store up to ${inr(FREE.stored)} photos</b><span>${inr(FREE.uploads)} lifetime photo uploads. Deleting photos doesn’t give uploads back.</span></p>
          <ul class="lx-feat inline">${FREE.features.map((t) => feat([t])).join('')}</ul></div>
          <a class="lx-btn glass" href="/signup?as=photographer" data-link>Start Free</a></div>
      </div>
      <p class="lx-gst">All prices exclude GST.</p>
    </div>

    <div class="lx-trust">
      <div class="lx-trust-head">
        <div><p class="lx-eye"><i></i>Loved by photographers</p><h2>Trusted by 5K+ users</h2></div>
        <div class="lx-proof"><div class="lx-stack">${REVIEWS.map((r) => `<span class="lx-av ${r.c}">${r.i}</span>`).join('')}</div><span class="lx-stars">★★★★★</span><small><b>4.9</b> average rating</small></div>
      </div>
      <div class="lx-rail"><div class="lx-track">${[0, 1].map((k) => REVIEWS.map((r) => `<article class="lx-rev"${k ? ' aria-hidden="true"' : ''}><p>“${r.q}”</p><div class="lx-who"><span class="lx-av ${r.c}">${r.i}</span><div><b>${r.n}</b><span>${r.w}</span></div><span class="lx-stars">${'★'.repeat(r.s)}${'☆'.repeat(5 - r.s)}</span></div></article>`).join('')).join('')}</div></div>
    </div>

    <footer class="lx-foot">
      <span>© ${new Date().getFullYear()} <span class="pk-name">piksnic</span></span>
      <a href="/find" data-link>Guest? Find your photos</a>
      <a href="/login" data-link>Log in</a>
      <span>Photo: Wikimedia Commons (CC0)</span>
    </footer>
  </section>`;

  app.querySelectorAll('[data-bill]').forEach((btn) => btn.addEventListener('click', () => {
    app.querySelectorAll('[data-bill]').forEach((x) => { x.classList.toggle('on', x === btn); x.setAttribute('aria-pressed', String(x === btn)); });
    app.querySelectorAll('.lx-plan[data-m]').forEach((c) => {
      const v = JSON.parse(c.dataset[btn.dataset.bill]);
      c.querySelectorAll('[data-v]').forEach((el) => { el.textContent = v[el.dataset.v]; });
    });
  }));
  // Enterprise: the message goes to the site's Inbox.
  app.querySelector('[data-sales]')?.addEventListener('click', () => modal({
    title: 'Contact Sales', submitLabel: 'Send',
    html: `<p class="small muted">Tell us about your studio and we’ll get back to you.</p>
      <label class="field"><span>Your name</span><input name="name" required maxlength="80" /></label>
      <label class="field"><span>Email or phone</span><input name="contact" required maxlength="120" /></label>
      <label class="field"><span>Studio or company</span><input name="company" maxlength="120" /></label>
      <label class="field"><span>What do you need?</span><textarea name="message" rows="3" maxlength="2000"></textarea></label>`,
    onSubmit: async (d) => { await api('/sales', { method: 'POST', body: d }); toast('Thanks! We’ll be in touch soon.'); },
  }));
  app.querySelector('[data-demo]')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Setting up…';
    try {
      await api('/demo', { method: 'POST' });
      await loadSession();
      toast('Welcome! This is a demo studio with sample projects.');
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
    try { await api('/access/' + code); go('/a/' + code); }
    catch (ex) { err.textContent = ex.message; }
  });
}
