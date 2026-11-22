// Log in (everyone with an account), and the couple's invite page.
import { api, esc, field, fmtRange, logoHtml } from '../ui.js';
import { go, loadSession, session } from '../main.js';

function shell(app, inner) {
  app.innerHTML = `
  <main class="auth">
    <div class="auth-art"><img src="/photos/bride-portrait.jpg" alt="" /><p>“Every guest found their photos before the reception ended.”</p></div>
    <div class="auth-side">
      <a class="wordmark" href="/" data-link aria-label="piksnic home">${logoHtml()}</a>
      <div class="auth-box">${inner}</div>
    </div>
  </main>`;
}

function wire(app, path, after) {
  const f = app.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = f.querySelector('.form-error');
    const btn = f.querySelector('button[type=submit]');
    err.textContent = '';
    btn.disabled = true;
    try {
      const r = await api(path, { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      await loadSession();
      after(r);
    } catch (ex) { err.textContent = ex.message; }
    finally { btn.disabled = false; }
  });
}

export function loginPage(app) {
  shell(app, `
    <h1 class="display">Welcome back</h1>
    <p class="muted">Photographers and couples log in here.</p>
    <form novalidate>
      ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
      ${field('Password', 'password', { type: 'password', required: true, attrs: 'autocomplete="current-password"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Log in</button>
    </form>
    <p class="switch">New to <span class="pk-name">piksnic</span>? <a href="/signup" data-link>Create an account</a></p>
    <p class="switch">Wedding guest? <a href="/find" data-link>Find your photos</a></p>`);
  const next = new URLSearchParams(location.search).get('next');
  wire(app, '/login', (r) => go(next && next.startsWith('/') ? next : r.role === 'client' ? '/couple' : '/studio', { replace: true }));
}

export async function invitePage(app, token) {
  shell(app, `<p class="muted">Opening your invite…</p>`);
  let inv;
  try { inv = await api('/invite/' + token); }
  catch (ex) {
    shell(app, `<h1 class="display">Invite not found</h1><p class="muted">${esc(ex.message)}. Ask your photographer to send the link again.</p><a class="btn dark" href="/login" data-link>Log in</a>`);
    return;
  }
  if (inv.taken) {
    shell(app, `<h1 class="display">${esc(inv.couple)}</h1><p class="muted">This invite is already set up. Log in with the email you used.</p><a class="btn dark lg" href="/login?next=/couple" data-link>Log in</a>`);
    return;
  }
  shell(app, `
    <p class="eyebrow">${esc(inv.studio)} invited you</p>
    <h1 class="display">${esc(inv.couple)}</h1>
    <p class="muted">${esc(fmtRange(inv.start_date, inv.end_date))}${inv.city ? ' · ' + esc(inv.city) : ''}. Create your login to see your schedule, photos and payments.</p>
    <form novalidate>
      ${field('Your name', 'name', { required: true, value: inv.client_name || '' })}
      ${field('Mobile', 'phone', { type: 'tel' })}
      ${field('Email', 'email', { type: 'email', required: true, value: inv.client_email || '' })}
      ${field('Choose a password (8+ characters)', 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Open our wedding</button>
    </form>`);
  wire(app, '/invite/' + token, () => go('/couple', { replace: true }));
}

// Private access link (/a/<key>): the photographer shared a gallery with a client/host or guest.
// Logged in: join and go straight in. Not logged in: quick sign-up (or log in), then straight in.
export async function accessPage(app, key) {
  shell(app, `<p class="muted">Opening…</p>`);
  let a;
  try { a = await api('/access/' + encodeURIComponent(key)); }
  catch (ex) {
    shell(app, `<h1 class="display">Link not valid</h1><p class="muted">${esc(ex.message)}</p><a class="btn dark" href="/" data-link>Go home</a>`);
    return;
  }
  const who = a.role === 'client' ? 'your gallery' : 'the photos';
  const head = `<p class="eyebrow">${esc(a.studio)} shared ${who} with you</p><h1 class="display">${esc(a.title)}</h1>
    <p class="muted">${esc([a.kind, fmtRange(a.start_date, a.end_date), a.city].filter(Boolean).join(' · '))}</p>`;
  if (a.status !== 'ok' && !a.joined) {
    const msg = { revoked: 'This access link was turned off by the photographer.', expired: 'This access link has expired.', full: 'This access link has reached its limit of people.' }[a.status];
    shell(app, `${head}<p class="form-error">${esc(msg)} Please ask ${esc(a.studio)} for a new link.</p>`);
    return;
  }
  if (session.user) {
    try { const r = await api(`/access/${encodeURIComponent(key)}/join`, { method: 'POST' }); return go(r.dest, { replace: true }); }
    catch (ex) { shell(app, `${head}<p class="form-error">${esc(ex.message)}</p>`); return; }
  }
  shell(app, `${head}
    <p class="muted">Create a quick account so only you can open ${who}.</p>
    <form novalidate>
      ${field('Your name', 'name', { required: true, attrs: 'autocomplete="name"' })}
      ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
      ${field('Choose a password (8+ characters)', 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Open ${a.role === 'client' ? 'my gallery' : 'my photos'}</button>
    </form>
    <p class="switch">Already have an account? <a href="/login?next=${encodeURIComponent('/a/' + key)}" data-link>Log in</a></p>`);
  const f = app.querySelector('form'), err = f.querySelector('.form-error');
  wire(app, `/access/${encodeURIComponent(key)}/signup`, (r) => go(r.dest, { replace: true }));
  f.addEventListener('submit', () => setTimeout(() => {
    if (/already exists/.test(err.textContent)) err.innerHTML = `An account with this email already exists. <a href="/login?next=${encodeURIComponent('/a/' + key)}" data-link>Log in</a>`;
  }, 900));
}
