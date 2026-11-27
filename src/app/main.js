// Page router: one page app, real addresses (/, /login, /studio/…, /couple, /g/CODE).
import { api, toast } from './ui.js';
import { startUpdates, checkForUpdate } from './updates.js';
import { landing } from './pages/landing.js';
import { loginPage, invitePage } from './pages/auth.js';
import { signupFlow } from './pages/onboarding.js';
// Load private workspaces and galleries only when their routes are opened.
let cleanupGuestCamera = () => {}; 
import { clearGoogle } from './google-auth.js';


const app = document.getElementById('app');
export const session = { user: null, studio: null, loaded: false };

export async function loadSession() {
  const r = await api('/me');
  session.user = r.user; session.studio = r.studio || null; session.loaded = true;
  return session;
}

export function go(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  checkForUpdate();
  render();
}

export async function logout() {
  try { await api('/logout', { method: 'POST' }); }
  catch { toast('Could not log out. Please try again.'); return; }
  clearGoogle();
  window.google?.accounts?.id?.disableAutoSelect?.();
  session.user = null; session.studio = null;
  toast('You are logged out');
  go('/');
}

const homeFor = (user) => (user?.role === 'photographer' ? '/studio' : user?.role === 'client' ? '/couple' : '/login');

let renderId = 0;
export async function render() {
  cleanupGuestCamera();
  const id = ++renderId;
  lastPage = location.pathname + location.search;
  if (!session.loaded) {
    try { await loadSession(); }
    catch {
      if (id !== renderId) return;
      app.innerHTML = '<main class="center-page"><h1 class="display">Reconnecting…</h1><p class="muted">Your session has not been cleared. Check your connection and try again.</p><button class="btn dark" data-retry-session>Try again</button></main>';
      app.querySelector('[data-retry-session]').onclick = () => render();
      return;
    }
  }
  if (id !== renderId) return;
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const parts = path.split('/').filter(Boolean);
  const user = session.user;
  const page = async (modulePromise, name, ...args) => {
    const module = await modulePromise;
    if (id !== renderId) return;
    if (module.cleanupGuestCamera) cleanupGuestCamera = module.cleanupGuestCamera;
    return module[name](app, ...args);
  };
  document.title = 'piksnic · Photo galleries, picks and guest selfie search';
  document.querySelector('dialog[data-login]')?.remove();
  window.scrollTo(0, 0);
  document.body.className = '';
  document.body.style.removeProperty('--glass-photo');

  if (path === '/') {
    if (new URLSearchParams(location.search).has('login')) {
      const params = new URLSearchParams(location.search);
      params.delete('login');
      return go(user ? homeFor(user) : '/login' + (params.size ? '?' + params : ''), { replace: true });
    }
    return landing(app, session);
  }
  // Shared links and codes all lead to "Who are you?"; clients/hosts and guests enter their own access key there.
  if (path === '/quotation-preview') {
    const { quotationPlayground } = await import('./pages/quotation-playground.js');
    return quotationPlayground(app);
  }
  if (path === '/find') return go('/signup?as=guest&gallery=1', { replace: true });
  if (path === '/login') return user ? go(homeFor(user), { replace: true }) : loginPage(app);
  if (path === '/signup') {
    const params = new URLSearchParams(location.search);
    const galleryEntry = params.has('gallery') || ['client', 'guest'].includes(params.get('as'));
    return user && !galleryEntry ? go(homeFor(user), { replace: true }) : signupFlow(app);
  }
  if (parts[0] === 'invite' && parts[1]) return invitePage(app, parts[1]);
  if (parts[0] === 'a' && parts[1]) return go('/signup?gallery=1', { replace: true });
  if (parts[0] === 'g' && parts[1]) return page(import('./pages/guest.js'), 'guestPage', parts[1].toUpperCase());
  if (parts[0] === 'p' && parts[1]) return page(import('./pages/gallery-page.js'), 'galleryPage', parts[1].toLowerCase());
  if (parts[0] === 'q' && parts[1]) return page(import('./pages/quotations.js'), 'sharedQuotePage', parts[1]);

  if (parts[0] === 'studio') {
    if (!user) return go('/login?next=' + encodeURIComponent(path), { replace: true });
    if (user.role !== 'photographer') return go(homeFor(user), { replace: true });
    return page(import('./pages/studio.js'), 'studioPage', parts.slice(1));
  }
  if (parts[0] === 'couple') {
    if (!user) return go('/login?next=' + encodeURIComponent(path), { replace: true });
    if (user.role !== 'client') return go(homeFor(user), { replace: true });
    return page(import('./pages/couple.js'), 'couplePage', parts.slice(1));
  }
  app.innerHTML = `<main class="center-page"><h1 class="display">Page not found</h1><p class="muted">This address does not exist.</p><a class="btn dark" href="/" data-link>Go home</a></main>`;
}

// Internal links (<a data-link>) change page without reloading.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
// Back/forward: re-render only when the page changes (not for #section jumps on the same page).
let lastPage = location.pathname + location.search;
window.addEventListener('popstate', () => {
  const page = location.pathname + location.search;
  if (page === lastPage && location.hash) return;
  render();
});
startUpdates();
render();
