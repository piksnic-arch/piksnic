// Public pages: the opening page (one shoot day shown as a glass card over a blurred photo),
// and "Find your wedding photos" for guests.
import { api, esc, toast, modal } from '../ui.js';
import { go, loadSession } from '../main.js';

// One sample wedding day. Each shoot is a card; its notes explain what the app does.
const SHOOTS = [
  {
    time: '10:00', label: 'Haldi · Ananya & Rohan', photo: 'haldi-joy', when: 'Haldi • 10:00 • Starts in 60 minutes',
    title: 'Leela Palace lawns, Udaipur', facts: ['2 hours long', '3 crew on shoot'],
    agenda: [
      ['Crew reminder', 'Arjun, Neha and Rahul got the time, venue and shot list on WhatsApp last evening.'],
      ['Shot list', 'Turmeric ritual, family candids and close-ups of the bride.'],
      ['Same-day upload', 'Photos go up tonight. Every face is found automatically.'],
      ['Guest selfie search', 'Guests scan the QR card, take a selfie and get only their own photos.'],
    ],
  },
  {
    time: '16:00', label: 'Mehndi · Ananya & Rohan', photo: 'mehndi-hand', when: 'Mehndi • 16:00 • Starts in 7 hours',
    title: 'Courtyard, Leela Palace', facts: ['3 hours long', '2 crew on shoot'],
    agenda: [
      ['Details first', 'Hands, henna patterns and the decor before guests arrive.'],
      ["The couple's page", 'Ananya has her own login: the schedule, every photo, every payment.'],
      ['Favourites', 'She hearts the photos she loves and sends her album picks in one tap.'],
      ['Editor task', 'Pooja gets the picks as a task with a due date. Nothing is lost on WhatsApp.'],
    ],
  },
  {
    time: '20:00', label: 'Sangeet · Ananya & Rohan', photo: 'couple', when: 'Sangeet • 20:00 • Starts in 11 hours',
    title: 'Durbar Hall, Leela Palace', facts: ['4 hours long', '4 crew on shoot'],
    agenda: [
      ['Payments', '₹1,00,000 advance received. ₹1,50,000 due before the wedding.'],
      ['Pay by UPI', 'The couple pays from their page with GPay, PhonePe or Paytm.'],
      ['Gentle reminders', 'One tap sends a polite WhatsApp reminder with your UPI ID.'],
      ['Always in view', 'What is due, overdue and received, across every wedding.'],
    ],
  },
  {
    time: '19:00', label: 'Wedding · tomorrow', photo: 'pheras', when: 'Wedding • 19:00 • Tomorrow',
    title: 'Lakeside mandap, Udaipur', facts: ['5 hours long', '4 crew on shoot'],
    agenda: [
      ['Pheras', 'Two angles on the mandap, one roaming for family reactions.'],
      ['Album', 'Picks become editing tasks; you track each one to done.'],
      ['Delivery', 'The couple downloads everything from their page, guests from theirs.'],
      ['Next booking', 'Add the next couple in a minute: dates, functions, crew.'],
    ],
  },
];
const DAY_START = 8, DAY_END = 22;
const pos = (t) => { const [h, m] = t.split(':').map(Number); return ((h + m / 60 - DAY_START) / (DAY_END - DAY_START)) * 100; };

function timeline(active) {
  const segs = [[0, 6], [9, 17], [20, 28], [31, 40], [44, 86], [90, 100]];
  const ticks = [];
  for (let h = DAY_START; h <= DAY_END; h += 0.5) ticks.push(`<b class="${h % 2 === 0 ? 'big' : ''}" style="left:${((h - DAY_START) / (DAY_END - DAY_START)) * 100}%"></b>`);
  const labels = ['08:00', ...SHOOTS.map((s) => s.time).filter((t, i, a) => a.indexOf(t) === i), '22:00'];
  return `<div class="op-tl" aria-hidden="true">
    <div class="segs">${segs.map(([a, b]) => `<i style="left:${a}%;width:${b - a}%"></i>`).join('')}<span class="pill" style="left:${pos(active.time)}%"></span></div>
    <div class="ticks">${ticks.join('')}</div>
    ${labels.map((t) => `<span class="lbl ${t === active.time ? 'on' : ''} ${t === '22:00' ? 'end' : ''}" style="left:${pos(t)}%">${t}</span>`).join('')}
  </div>`;
}

const cardInner = (s) => `
  <div class="who"><i style="background-image:url(/photos/${s.photo}.jpg)"></i>${esc(s.label.split(' · ')[1] || 'Ananya & Rohan')}</div>
  <div class="meta">${esc(s.when)}</div>`;

export function landing(app, session) {
  const u = session.user;
  const dash = u ? (u.role === 'photographer' ? '/studio' : '/couple') : null;
  let i = 0;
  document.body.className = 'op-body';

  app.innerHTML = `
  <main class="op">
    ${SHOOTS.map((s, n) => `<div class="op-bg ${n === 0 ? 'on' : ''}" data-bg="${n}" style="background-image:url(/photos/${s.photo}.jpg)"></div>`).join('')}
    <div class="op-shade"></div><div class="op-grain"></div>
    <a class="op-mark" href="/" data-link><b>Your</b>Studio</a>
    ${dash ? `<a class="op-login" href="${dash}" data-link>Dashboard</a>` : '<a class="op-login" href="/login" data-link>Log in</a>'}

    <nav class="op-list" aria-label="Shoots today">
      ${SHOOTS.map((s, n) => `<button data-i="${n}" class="${n === 0 ? 'on' : ''}"><time>${s.time}</time>${esc(s.label.split(' · ')[0])}${n === 3 ? ' · tomorrow' : ''}</button>`).join('')}
    </nav>

    <div class="op-stack">
      <div class="op-card peek up" data-step="-1" aria-label="Previous shoot"></div>
      <article class="op-card main" aria-live="polite"></article>
      <div class="op-card peek down" data-step="1" aria-label="Next shoot"></div>
    </div>

    <div class="op-ask">
      ${dash
        ? `<p>Welcome back, ${esc(u.name.split(' ')[0])}. Your weddings are <b>waiting in your dashboard</b>.</p>`
        : `<p>This is <b>one shoot day</b> in YourStudio. Crew, photos, picks and payments. Want to <b>run your next wedding</b> this way?</p>`}
      <div class="op-btns">
        ${dash ? `<a href="${dash}" data-link>Open dashboard</a>` : '<a href="/signup" data-link>Get started</a><button data-demo>Demo</button>'}
        <button data-next>Next</button>
        <button data-other aria-expanded="false">Other</button>
        <div class="op-menu" hidden>
          ${dash ? '<button data-logout>Log out</button>' : '<a href="/login" data-link>Log in</a>'}
          <a href="/find" data-link>Find my photos</a>
          <button data-pricing>Pricing</button>
          <a href="/prototype.html">Design prototype</a>
        </div>
      </div>
    </div>
  </main>`;

  const main = app.querySelector('.op-card.main');
  const up = app.querySelector('.op-card.up'), down = app.querySelector('.op-card.down');
  const draw = () => {
    const s = SHOOTS[i];
    main.innerHTML = `<div class="op-anim" style="display:flex;flex-direction:column;flex:1;min-height:0">
      ${cardInner(s)}
      <div class="op-body-text">
        <p class="facts">${esc(s.title)}${s.facts.map((f) => `<span>${esc(f)}</span>`).join('')}</p>
        <dl class="agenda">${s.agenda.map(([h, t]) => `<dt>${esc(h)}</dt><dd>${esc(t)}</dd>`).join('')}</dl>
      </div>
      ${timeline(s)}</div>`;
    const prev = SHOOTS[(i + SHOOTS.length - 1) % SHOOTS.length], next = SHOOTS[(i + 1) % SHOOTS.length];
    up.innerHTML = timeline(prev);
    down.innerHTML = cardInner(next);
    app.querySelectorAll('[data-bg]').forEach((b) => b.classList.toggle('on', +b.dataset.bg === i));
    app.querySelectorAll('.op-list button').forEach((b) => b.classList.toggle('on', +b.dataset.i === i));
  };
  const show = (n) => { i = (n + SHOOTS.length) % SHOOTS.length; draw(); };
  draw();

  app.querySelectorAll('.op-list button').forEach((b) => b.addEventListener('click', () => show(+b.dataset.i)));
  app.querySelectorAll('[data-step]').forEach((c) => c.addEventListener('click', () => show(i + +c.dataset.step)));
  app.querySelector('[data-next]').addEventListener('click', () => show(i + 1));
  const key = (e) => {
    if (!document.body.classList.contains('op-body')) return document.removeEventListener('keydown', key);
    if (e.key === 'ArrowDown') show(i + 1);
    if (e.key === 'ArrowUp') show(i - 1);
  };
  document.addEventListener('keydown', key);

  const menu = app.querySelector('.op-menu'), other = app.querySelector('[data-other]');
  other.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; other.setAttribute('aria-expanded', String(!menu.hidden)); });
  app.querySelector('.op').addEventListener('click', (e) => { if (!e.target.closest('.op-menu,[data-other]')) menu.hidden = true; });

  app.querySelector('[data-pricing]').addEventListener('click', () => {
    menu.hidden = true;
    modal({
      title: 'Simple pricing in rupees', wide: true,
      html: `<div class="plans">
        <div class="plan"><h4>Starter</h4><p class="price">₹0</p><p class="muted">2 weddings, 2,000 photos</p></div>
        <div class="plan on"><h4>Studio</h4><p class="price">₹4,990<small>/year</small></p><p class="muted">Unlimited weddings, 1,00,000 photos, guest selfie search</p></div>
        <div class="plan"><h4>Pro</h4><p class="price">₹12,990<small>/year</small></p><p class="muted">5,00,000 photos, team logins, your own branding</p></div>
      </div><p style="margin-top:18px"><a class="btn dark" href="/signup" data-link data-close>Get started free</a></p>`,
    });
  });

  app.querySelector('[data-logout]')?.addEventListener('click', async () => {
    const { logout } = await import('../main.js');
    logout();
  });

  app.querySelector('[data-demo]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = 'Opening…';
    try {
      await api('/demo', { method: 'POST' });
      await loadSession();
      toast('Welcome! This is a demo studio with sample weddings.');
      go('/studio');
    } catch (ex) { toast(ex.message, 'bad'); b.disabled = false; b.textContent = 'Demo'; }
  });
}

export function findWedding(app) {
  app.innerHTML = `
  <main class="center-page">
    <a class="wordmark" href="/" data-link><b>Your</b>Studio</a>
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
