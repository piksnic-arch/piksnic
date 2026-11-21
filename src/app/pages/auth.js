// Sign up (photographers), log in (everyone with an account), and the couple's invite page.
import { api, esc, field, fmtRange, logoHtml } from '../ui.js';
import { go, loadSession } from '../main.js';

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
    <p class="switch">New photographer? <a href="/signup" data-link>Create your studio</a></p>
    <p class="switch">Wedding guest? <a href="/find" data-link>Find your photos</a></p>`);
  const next = new URLSearchParams(location.search).get('next');
  wire(app, '/login', (r) => go(next && next.startsWith('/') ? next : r.role === 'client' ? '/couple' : '/studio', { replace: true }));
}

export function signupPage(app) {
  shell(app, `
    <h1 class="display">Create your studio</h1>
    <p class="muted">Free to start. You can add your team later.</p>
    <form novalidate>
      ${field('Your name', 'name', { required: true, attrs: 'autocomplete="name"' })}
      ${field('Studio name', 'studio', { required: true, placeholder: 'e.g. Kapoor Films' })}
      ${field('Mobile (for WhatsApp)', 'phone', { type: 'tel', placeholder: '98xxxxxxxx', attrs: 'autocomplete="tel"' })}
      ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
      ${field('Password (8+ characters)', 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="8"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Get started</button>
    </form>
    <p class="switch">Already have an account? <a href="/login" data-link>Log in</a></p>`);
  wire(app, '/signup', () => go('/studio', { replace: true }));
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
