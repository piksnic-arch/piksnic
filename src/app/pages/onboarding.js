// Sign up = a short onboarding: pick who you are, then a few quiet steps in the glass look of the inside pages.
// Photographer → studio dashboard. Client/host → their home (gallery once a photographer links them).
// Hosts and guests sign in first, then enter their role-specific private gallery key.
import { api, esc, field, logoHtml, fmtDate } from '../ui.js';
import { go, loadSession, logout, session } from '../main.js';
import { googleSlot, mountGoogle, pendingGoogle, clearGoogle } from '../google-auth.js';
import { loginPage } from './auth.js';

const KINDS = ['Wedding', 'Pre-wedding', 'Engagement', 'Birthday', 'Baby & family', 'Maternity', 'Portrait', 'Fashion', 'Corporate event', 'Product & brand', 'Other'];

const ICON = {
  photographer: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h3l1.6-2.2h6.8L17 8.5h3v10H4z"/><circle cx="12" cy="13.2" r="3.3"/></svg>',
  client: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19.5s-7-4.3-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.2c0 5-7 9.3-7 9.3z"/></svg>',
  guest: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2"/></svg>',
};

export function frame(app, inner) {
  document.body.className = 'glass ob-page' + (localStorage.getItem('theme') === 'dusk' ? ' dusk' : '');
  app.innerHTML = `
  <header class="fr-top"><a class="fr-brand" href="/" data-link aria-label="piksnic home">${logoHtml()}</a></header>
  <main class="ob"><section class="ob-card">${inner}</section></main>`;
}

const dots = (n, of) => `<div class="ob-dots" aria-label="Step ${n} of ${of}">${Array.from({ length: of }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div>`;

export function signupFlow(app) {
  const as = new URLSearchParams(location.search).get('as');
  const gallery = new URLSearchParams(location.search).has('gallery');
  if (as === 'photographer') return roleForm(app, as);
  if (as === 'client' || as === 'guest') return keyForm(app, as);
  frame(app, `
    ${dots(1, 3)}
    <p class="ob-eye">Welcome to <span class="pk-name">piksnic</span></p>
    <h1 class="ob-h">Who are you?</h1>
    <div class="ob-roles">
      <button type="button" class="ob-role" data-role="photographer">${ICON.photographer}<span><b>Photographer</b><small>Run your studio, deliver galleries</small></span></button>
      <button type="button" class="ob-role" data-role="client">${ICON.client}<span><b>Client or host</b><small>See and pick photos from your event</small></span></button>
      <button type="button" class="ob-role" data-role="guest">${ICON.guest}<span><b>Guest</b><small>Sign in and find your photos</small></span></button>
    </div>
    <p class="ob-alt">Already have an account? <a href="/login" data-link>Log in</a></p>`);
  app.querySelectorAll('[data-role]').forEach((b) => (b.onclick = () => {
    history.pushState({ ob: 1 }, '', '/signup?as=' + b.dataset.role + (gallery ? '&gallery=1' : ''));
    b.dataset.role === 'photographer' ? roleForm(app, 'photographer') : keyForm(app, b.dataset.role);
  }));
}

// Back to "Who are you?": use the browser history when we came from it, otherwise go there directly.
function toPicker(app) {
  if (history.state?.ob) history.back();
  else { history.replaceState(null, '', '/signup' + (new URLSearchParams(location.search).has('gallery') ? '?gallery=1' : '')); signupFlow(app); }
}

function roleForm(app, role) {
  const photo = role === 'photographer';
  const details = photo ? `
      ${field('Your name', 'name', { required: true, attrs: 'autocomplete="name"' })}
      ${field('Studio name', 'studio', { required: true })}
      <div class="ob-row">${field('Mobile (for WhatsApp)', 'phone', { type: 'tel', attrs: 'autocomplete="tel"' })}${field('City', 'city', {})}</div>
      ${field('Website or Instagram (optional)', 'website', { placeholder: 'instagram.com/yourstudio' })}`
    : `
      ${field('Your name', 'name', { required: true, attrs: 'autocomplete="name"' })}
      ${field('Event name', 'event_name', { required: true, placeholder: 'e.g. Ananya & Rohan’s wedding' })}
      <div class="ob-row"><label class="field"><span>Type of event</span><select name="event_kind">${KINDS.map((k) => `<option>${k}</option>`).join('')}</select></label>${field('Date', 'event_date', { type: 'date' })}</div>
      <div class="ob-row">${field('City', 'city')}${field('Mobile', 'phone', { type: 'tel', attrs: 'autocomplete="tel"' })}</div>
      ${field('Your photographer (optional)', 'photographer', { placeholder: 'Studio name' })}`;
  frame(app, `
    ${dots(2, 3)}
    <button type="button" class="ob-back" data-back aria-label="Back">←</button>
    <form novalidate>
      <div class="ob-step" data-step="1">
        <p class="ob-eye">${photo ? 'Photographer' : 'Client or host'}</p>
        <h1 class="ob-h">Create your login</h1>
        <p class="ob-sub">${photo ? 'Free to start. You can add your team later.' : 'You’ll use this to come back to your photos any time.'}</p>
        ${googleSlot()}
        ${field('Email', 'email', { type: 'email', required: true, attrs: 'autocomplete="email"' })}
        ${field('Password (8+ characters)' , 'password', { type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="8"' })}
      </div>
      <div class="ob-step" data-step="2" hidden>
        <p class="ob-eye">Last step</p>
        <h1 class="ob-h">${photo ? 'About your studio' : 'About your event'}</h1>
        <p class="ob-sub">${photo ? 'This shows on your galleries. You can change it later in Settings.' : 'So your photographer and your photos find you.'}</p>
        ${details}
      </div>
      <input type="hidden" name="role" value="${role}" />
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">Continue</button>
      <p class="ob-legal">By creating an account you agree to the <a href="/terms" target="_blank" rel="noopener">Terms</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</p>
    </form>`);
  const f = app.querySelector('form'), err = f.querySelector('.form-error'), btn = f.querySelector('[type=submit]');
  const steps = [...f.querySelectorAll('.ob-step')];
  let at = 0, googleMounted = false;
  const useGoogle = () => {
    const identity = pendingGoogle();
    if (!identity) return;
    if (!f.name.value) f.name.value = identity.name;
    f.email.value = identity.email;
    f.email.readOnly = true;
    f.password.required = false;
    f.password.closest('.field').hidden = true;
    f.querySelector('[data-google]').textContent = `Continue as ${identity.email} with Google. No password needed.`;
  };
  useGoogle();
  const show = (i) => {
    at = i;
    steps.forEach((s, k) => { s.hidden = k !== i; });
    steps[i].classList.remove('in'); void steps[i].offsetWidth; steps[i].classList.add('in');
    app.querySelector('.ob-dots').outerHTML = dots(i + 2, 3);
    btn.textContent = i ? (photo ? 'Create my studio' : 'Create my account') : 'Continue';
    if (!i && !googleMounted && !pendingGoogle()) {
      googleMounted = true;
      mountGoogle(app, {
        onLogin: async (r) => { await loadSession(); go(r.role === 'client' ? '/couple' : '/studio', { replace: true }); },
        onNew: () => { useGoogle(); show(1); },
      });
    }
    err.textContent = '';
    steps[i].querySelector('input')?.focus({ preventScroll: true });
  };
  app.querySelector('[data-back]').onclick = () => (at ? show(0) : toPicker(app));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const bad = [...steps[at].querySelectorAll('[required]')].find((x) => !x.value.trim());
    if (bad) { err.textContent = `Please fill in “${bad.closest('.field').querySelector('span').textContent}”`; bad.focus(); return; }
    if (!pendingGoogle() && f.password.closest('.field').hidden) { err.textContent = 'Google sign-in expired. Please reload and sign in again.'; return; }
    if (!pendingGoogle() && !f.email.validity.valid) { if (at) show(0); err.textContent = 'Please enter a valid email'; f.email.focus(); return; }
    if (!pendingGoogle() && f.password.value.length < 8) { err.textContent = 'Password must be at least 8 characters'; return; }
    if (at === 0) return show(1);
    btn.disabled = true; btn.textContent = 'Setting up…';
    try {
      await api('/signup', { method: 'POST', body: { ...Object.fromEntries(new FormData(f)), ...(pendingGoogle() ? { credential: pendingGoogle().credential } : {}) } });
      clearGoogle();
      await loadSession();
      const w = welcome(f.name.value.trim());
      await w.shown;
      // The dashboard is built underneath the welcome, then the welcome dissolves away to reveal it.
      go(photo ? '/studio' : '/couple', { replace: true });
      await w.reveal();
    } catch (ex) {
      err.textContent = ex.message; btn.disabled = false; btn.textContent = photo ? 'Create my studio' : 'Create my account';
      if (/already exists/.test(ex.message)) err.innerHTML = `${esc(ex.message.replace(' Please log in.', ''))} <a href="/login" data-link>Log in</a>`;
    }
  });
  show(pendingGoogle() ? 1 : 0);
}

// Turns a code, a /g/ link or a gallery link into an address inside the app.
function placeFor(v) {
  v = v.trim();
  const m = v.match(/\/(a\/[A-Za-z0-9]{4,64}|g\/[A-Za-z0-9]{4,12}|p\/[a-f0-9]{24}(?:\?k=[a-f0-9]+)?|invite\/[a-f0-9]{32})/);
  if (m) return '/' + m[1].replace(/^g\/(.*)$/, (_, c) => 'a/' + c.toUpperCase());
  const code = v.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length >= 4 && code.length <= 12 ? '/a/' + code : null;
}

// Client/host: name, email and the host access key. Guest: name and the guest access key.
// The server only accepts a host key here as a host and a guest key as a guest.
function keyForm(app, role) {
  if (!session.user) return loginPage(app, { galleryRole: role, create: true });
  const host = role === 'client';
  frame(app, `
    ${dots(3, 3)}
    <button type="button" class="ob-back" data-back aria-label="Back">←</button>
    <p class="ob-eye">${host ? 'Client or host' : 'Guest'}</p>
    <h1 class="ob-h">${host ? 'Open your gallery' : 'See the photos'}</h1>
    <p class="ob-sub">Signed in as ${esc(session.user.email)}. Enter the ${host ? 'host' : 'guest'} access key your photographer gave you.</p>
    <form novalidate>
      ${field(host ? 'Host access key' : 'Guest access key', 'key', { required: true, placeholder: 'e.g. 7KQ2-M9XA-4HPD', attrs: 'autocomplete="off" autocapitalize="characters" spellcheck="false"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark lg full" type="submit">${host ? 'Open my gallery' : 'Open the photos'}</button>
    </form>`);
  app.querySelector('[data-back]').onclick = () => toPicker(app);
  const f = app.querySelector('form'), err = f.querySelector('.form-error'), btn = f.querySelector('[type=submit]');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const bad = [...f.querySelectorAll('[required]')].find((x) => !x.value.trim());
    if (bad) { err.textContent = `Please fill in “${bad.closest('.field').querySelector('span').textContent}”`; bad.focus(); return; }
    btn.disabled = true;
    try {
      const r = await api('/enter', { method: 'POST', body: { role, key: f.key.value } });
      go(r.dest, { replace: true });
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
  });
}

// Home for a client/host who signed up before a photographer linked them.
export function clientWaiting(app, profile) {
  const pr = profile || {};
  const meta = [pr.event_kind, pr.event_date ? fmtDate(pr.event_date) : '', pr.city].filter(Boolean).map(esc).join(' · ');
  frame(app, `
    <p class="ob-eye">Hi ${esc((session.user?.name || '').split(' ')[0])}</p>
    <h1 class="ob-h">${esc(pr.event_name || 'Your event')}</h1>
    ${meta ? `<p class="ob-sub">${meta}</p>` : ''}
    <div class="ob-wait">
      <span class="ob-pulse" aria-hidden="true"></span>
      <p><b>Your gallery will appear here.</b><br>When ${pr.photographer ? esc(pr.photographer) : 'your photographer'} sends your private gallery link, open it once while logged in. After that your photos open right here.</p>
    </div>
    <form novalidate class="ob-open">
      ${field('Got a gallery link already?', 'code', { placeholder: 'Paste the link or code', attrs: 'autocomplete="off"' })}
      <p class="form-error" role="alert"></p>
      <button class="btn ghost lg full" type="submit">Open</button>
    </form>
    <p class="ob-alt"><button type="button" class="link" data-out>Log out</button></p>`);
  app.querySelector('[data-out]').onclick = logout;
  const f = app.querySelector('form'), err = f.querySelector('.form-error');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const to = placeFor(f.code.value);
    if (!to) { err.textContent = 'Please paste the full link your photographer sent.'; return; }
    go(to);
  });
}

// Full-screen welcome after sign up: small "Welcome to piksnic", then the name, large.
// shown: resolves once the greeting has played (tap or any key skips ahead).
// reveal(): waits until the page underneath has content, then slowly fades + unblurs the welcome away.
function welcome(name) {
  const first = name.split(/\s+/)[0] || name;
  const el = document.createElement('div');
  el.className = 'wl';
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="wl-in"><p class="wl-eye">Welcome to <span class="pk-name">piksnic</span></p>
    <h1 class="wl-name" aria-label="${esc(first)}">${[...first].map((c, i) => `<span style="--i:${i}">${esc(c)}</span>`).join('')}</h1>
    <i class="wl-line"></i></div>`;
  document.body.append(el);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let skip;
  const shown = new Promise((res) => {
    const t = setTimeout(res, reduced ? 1400 : 3300);
    skip = () => { clearTimeout(t); res(); };
    el.addEventListener('click', skip, { once: true });
    addEventListener('keydown', skip, { once: true });
  });
  const ready = () => {
    const v = document.querySelector('#view, #ctab, .ob-card, .gal-grid');
    return v && !/^\s*(Loading|Opening)…?\s*$/.test(v.textContent) && v.textContent.trim().length > 0;
  };
  const reveal = async () => {
    removeEventListener('keydown', skip);
    for (let n = 0; n < 40 && !ready(); n++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    el.classList.add('out');
    await new Promise((r) => setTimeout(r, reduced ? 300 : 1500));
    el.remove();
  };
  return { shown, reveal };
}
