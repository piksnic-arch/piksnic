// Page router: one page app, real addresses (/, /login, /studio/…, /couple, /g/CODE).
import { api, toast } from './ui.js';
import { landing } from './pages/landing.js';
import { loginPage, invitePage } from './pages/auth.js';
import { signupFlow } from './pages/onboarding.js';
import { studioPage } from './pages/studio.js';
import { couplePage } from './pages/couple.js';
import { guestPage } from './pages/guest.js';
import { galleryPage } from './pages/gallery-page.js';

const app = document.getElementById('app');
export const session = { user: null, studio: null, loaded: false };

export async function loadSession() {
  const r = await api('/me').catch(() => ({ user: null }));
  session.user = r.user; session.studio = r.studio || null; session.loaded = true;
  return session;
}

export function go(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  render();
}

export async function logout() {
  await api('/logout', { method: 'POST' }).catch(() => {});
  session.user = null; session.studio = null;
  toast('You are logged out');
  go('/');
}

const homeFor = (user) => (user?.role === 'photographer' ? '/studio' : user?.role === 'client' ? '/couple' : '/login');

let renderId = 0;
export async function render() {
  const id = ++renderId;
  lastPage = location.pathname + location.search;
  if (!session.loaded) await loadSession();
  if (id !== renderId) return;
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const parts = path.split('/').filter(Boolean);
  const user = session.user;
  window.scrollTo(0, 0);
  document.body.className = '';
  document.body.style.removeProperty('--glass-photo');

  if (path === '/') return landing(app, session);
  // Shared links and codes all lead to "Who are you?"; clients/hosts and guests enter their own access key there.
  if (path === '/find') return go('/signup?as=guest&gallery=1', { replace: true });
  if (path === '/login') return user ? go(homeFor(user), { replace: true }) : loginPage(app);
  if (path === '/signup') return user && !new URLSearchParams(location.search).has('gallery') ? go(homeFor(user), { replace: true }) : signupFlow(app);
  if (parts[0] === 'invite' && parts[1]) return invitePage(app, parts[1]);
  if (parts[0] === 'a' && parts[1]) return go('/signup?gallery=1', { replace: true });
  if (parts[0] === 'g' && parts[1]) return guestPage(app, parts[1].toUpperCase());
  if (parts[0] === 'p' && parts[1]) return galleryPage(app, parts[1].toLowerCase());

  if (parts[0] === 'studio') {
    if (!user) return go('/login?next=' + encodeURIComponent(path), { replace: true });
    if (user.role !== 'photographer') return go(homeFor(user), { replace: true });
    return studioPage(app, parts.slice(1));
  }
  if (parts[0] === 'couple') {
    if (!user) return go('/login?next=' + encodeURIComponent(path), { replace: true });
    if (user.role !== 'client') return go(homeFor(user), { replace: true });
    return couplePage(app, parts.slice(1));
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
render();
