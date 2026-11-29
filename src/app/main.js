// Page router: one page app, real addresses (/, /login, /studio/…, /couple, /g/CODE).
import { api, toast } from './ui.js';
import { startUpdates, checkForUpdate } from './updates.js';
import { landing } from './pages/landing.js';
import { loginPage, invitePage, forgotPage, resetPage } from './pages/auth.js';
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
  smoothRender();
}

// Page changes cross-fade: the browser keeps showing the current screen while the next one is built, so a
// half-drawn page, an empty content area or a background swap is never seen. The old screen is held at most
// 400 ms; slower pages then fade in with their own loading state. Redirects during a change join it.
let changing = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function smoothRender() {
  if (changing || !document.startViewTransition || document.visibilityState === 'hidden' || matchMedia('(prefers-reduced-motion: reduce)').matches) return render();
  changing = true;
  let finished;
  try {
    const t = document.startViewTransition(() => Promise.race([render().catch(() => {}), wait(400)]));
    finished = t.updateCallbackDone.catch(() => {});
    t.ready.catch(() => {}); t.finished.catch(() => {});
  } catch { changing = false; return render(); }
  return finished.finally(() => { changing = false; });
}

// Each page sets its own background (body class). Clear the previous one only when the next page is ready to
// draw, never while its code is still loading, or the background flashes to the plain light colour.
function resetBody() {
  document.body.className = '';
  document.body.style.removeProperty('--glass-photo');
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
    resetBody();
    if (module.cleanupGuestCamera) cleanupGuestCamera = module.cleanupGuestCamera;
    return module[name](app, ...args);
  };
  document.title = 'piksnic · Photo galleries, picks and guest selfie search';
  document.querySelector('link[rel=canonical]')?.setAttribute('href', 'https://www.piksnic.com/');
  document.querySelector('dialog[data-login]')?.remove();
  window.scrollTo(0, 0);
  const lazy = ['g', 'p', 'q', 'studio', 'couple'].includes(parts[0]) && parts.length > (parts[0] === 'studio' || parts[0] === 'couple' ? 0 : 1);
  if (!lazy && path !== '/quotation-preview') resetBody();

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
    if (id !== renderId) return;
    resetBody();
    return quotationPlayground(app);
  }
  if (path === '/find') return go('/signup?as=guest&gallery=1', { replace: true });
  if (path === '/login') return user ? go(homeFor(user), { replace: true }) : loginPage(app);
  if (path === '/forgot-password') return forgotPage(app);
  if (path === '/reset-password') return resetPage(app);
  if (path === '/event-cloud') { const { eventCloudPage } = await import('./pages/event-cloud.js'); if (id !== renderId) return; return eventCloudPage(app, session); }
  if (path === '/live-upload') { const { liveGuidePage } = await import('./pages/live-guide.js'); if (id !== renderId) return; return liveGuidePage(app, session); }
  if (path === '/about') { const { aboutPage } = await import('./pages/about.js'); if (id !== renderId) return; return aboutPage(app, session); }
  if (path === '/privacy' || path === '/terms') { const { legalPage } = await import('./pages/legal.js'); if (id !== renderId) return; return legalPage(app, path.slice(1)); }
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
  smoothRender();
});
startUpdates();
render();
