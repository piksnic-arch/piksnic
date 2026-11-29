// Log in (everyone with an account), and the couple's invite page.
import { api, esc, field, fmtRange, logoHtml } from '../ui.js';
import { go, loadSession } from '../main.js';
import { googleSlot, mountGoogle, pendingGoogle, clearGoogle } from '../google-auth.js';
import { frame } from './onboarding.js';

function shell(app, inner) {
  app.innerHTML = `
  <main class="auth">
    <div class="auth-art"><img src="/photos/bride-portrait.jpg" alt="" /></div>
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

export function loginPage(app, { galleryRole = '', create = false } = {}) {
  const next = new URLSearchParams(location.search).get('next');
  const after = (r) => go(galleryRole ? `/signup?as=${galleryRole}&gallery=1` : next && next.startsWith('/') && !next.startsWith('//') ? next : r.role === 'client' ? '/couple' : '/studio', { replace: true });
  frame(app, `
    <p class="ob-eye">${galleryRole === 'guest' ? 'Guest' : galleryRole === 'client' ? 'Client or host' : 'Welcome back'}</p>
    <h1 class="ob-h">${create ? 'Create your login' : 'Log in'}</h1>
    ${galleryRole ? '<p class="ob-sub">Sign in first. Your private gallery key comes next.</p>' : ''}
    <form novalidate>
      ${googleSlot()}
      ${create ? field('Your name', 'name', { required: true, attrs: 'autocomplete="name"' }) : ''}
      ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
      ${field(create ? 'Password (8+ characters)' : 'Password', 'password', { type: 'password', required: true, attrs: create ? 'autocomplete="new-password" minlength="8"' : 'autocomplete="current-password"' })}
      ${create ? '' : '<p class="ob-forgot"><a href="/forgot-password" data-link>Forgot password?</a></p>'}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">${create ? 'Create account & continue' : 'Log in'}</button>
    </form>
    ${galleryRole ? `<p class="ob-alt">${create ? 'Already have an account?' : 'New here?'} <button type="button" class="link" data-mode>${create ? 'Log in' : 'Create an account'}</button></p>` : '<p class="ob-alt">New to <span class="pk-name">piksnic</span>? <a href="/signup" data-link>Create an account</a></p>'}
    <p class="ob-alt"><a href="/signup?gallery=1" data-link>Choose who you are</a></p>`);
  const f = app.querySelector('form'), err = f.querySelector('.form-error');
  const finish = async (result) => { await loadSession(); after(result); };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    const button = f.querySelector('[type=submit]');
    button.disabled = true; err.textContent = '';
    try {
      const data = Object.fromEntries(new FormData(f));
      const result = await api(create ? '/signup' : '/login', { method: 'POST', body: { ...data, ...(create ? { role: galleryRole, gallery: true } : {}) } });
      clearGoogle();
      await finish(result);
    } catch (ex) { err.textContent = ex.message; }
    finally { button.disabled = false; }
  });
  app.querySelector('[data-mode]')?.addEventListener('click', () => {
    clearGoogle();
    loginPage(app, { galleryRole, create: !create });
  });
  const onNew = async (identity) => {
    if (!galleryRole) return go('/signup');
    const result = await api('/signup', { method: 'POST', body: { role: galleryRole, gallery: true, name: identity.name || identity.email.split('@')[0], credential: identity.credential } });
    clearGoogle();
    await finish(result);
  };
  const identity = pendingGoogle();
  if (identity && galleryRole) {
    err.textContent = 'Setting up your login…';
    onNew(identity).catch((ex) => { err.textContent = ex.message; });
  } else mountGoogle(app, { onLogin: finish, onNew });
}

// Forgot password: asks for the email and always answers the same way (accounts cannot be discovered).
export function forgotPage(app) {
  frame(app, `
    <p class="ob-eye">Account help</p>
    <h1 class="ob-h">Forgot your password?</h1>
    <p class="ob-sub">Enter the email you log in with. We'll send you a link to choose a new password.</p>
    <form novalidate>
      ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Send reset link</button>
    </form>
    <p class="ob-alt">Remembered it? <a href="/login" data-link>Log in</a></p>`);
  const f = app.querySelector('form'), err = f.querySelector('.form-error');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    const button = f.querySelector('[type=submit]');
    button.disabled = true; err.textContent = '';
    try {
      const email = new FormData(f).get('email');
      await api('/password/forgot', { method: 'POST', body: { email } });
      frame(app, `
        <p class="ob-eye">Check your email</p>
        <h1 class="ob-h">Reset link sent</h1>
        <p class="ob-sub">If an account exists for <b>${esc(email)}</b>, a link to reset your password is on its way. It works once and expires in 1 hour. Check your spam folder if you don't see it in a few minutes.</p>
        <p class="ob-alt"><a href="/login" data-link>Back to log in</a></p>`);
    } catch (ex) { err.textContent = ex.message; button.disabled = false; }
  });
}

// The link from the reset email: choose a new password (every other device is signed out).
export function resetPage(app) {
  const token = new URLSearchParams(location.search).get('token') || '';
  frame(app, `
    <p class="ob-eye">Account help</p>
    <h1 class="ob-h">Choose a new password</h1>
    <form novalidate>
      ${field('New password (8+ characters)', 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="8"' })}
      ${field('Repeat new password', 'again', { type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="8"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Save new password</button>
    </form>
    <p class="ob-alt">Link not working? <a href="/forgot-password" data-link>Send a new one</a></p>`);
  // Keep the token out of the address bar and history once it has been read.
  history.replaceState(history.state, '', '/reset-password');
  const f = app.querySelector('form'), err = f.querySelector('.form-error');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    const d = Object.fromEntries(new FormData(f));
    if (d.password !== d.again) { err.textContent = 'The two passwords are not the same.'; return; }
    const button = f.querySelector('[type=submit]');
    button.disabled = true; err.textContent = '';
    try {
      const r = await api('/password/reset', { method: 'POST', body: { token, password: d.password } });
      await loadSession();
      go(r.role === 'client' ? '/couple' : '/studio', { replace: true });
    } catch (ex) { err.textContent = ex.message; button.disabled = false; }
  });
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
    ${inv.start_date || inv.city ? `<p class="muted">${esc([inv.start_date ? fmtRange(inv.start_date, inv.end_date) : '', inv.city].filter(Boolean).join(' · '))}</p>` : ''}
    <p class="muted">Create your login to view your photos.</p>
    <form novalidate>
      ${field('Your name', 'name', { required: true, value: inv.client_name || '' })}
      ${field('Mobile', 'phone', { type: 'tel' })}
      ${field('Email', 'email', { type: 'email', required: true, value: inv.client_email || '' })}
      ${field('Choose a password (8+ characters)', 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Open gallery</button>
    </form>`);
  wire(app, '/invite/' + token, () => go('/couple', { replace: true }));
}

