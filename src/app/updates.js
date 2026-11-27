// Release refreshes preserve cookies/storage and wait for work to be safely saved.
export const BUILD_ID = typeof __PIKSNIC_BUILD_ID__ === 'string' ? __PIKSNIC_BUILD_ID__ : 'development';
let holds = 0, pending = '', checking = false, applying = false, timer, lastCheck = 0;
const dirty = new Map(), unsavedRoots = new Set();
export function markUnsaved(root) { unsavedRoots.add(root); scheduleUpdate(); }
const valueOf = el => el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value;

export function holdUpdates() {
  holds++;
  let released = false;
  return () => { if (!released) { released = true; holds--; scheduleUpdate(); } };
}
export function markSaved(root) {
  for (const el of unsavedRoots) if (el === root || root.contains(el)) unsavedRoots.delete(el);
  for (const el of dirty.keys()) if (el === root || root.contains(el)) dirty.delete(el);
  scheduleUpdate();
}
function unsafe() {
  for (const [el, value] of dirty) if (!el.isConnected || valueOf(el) === value) dirty.delete(el);
  for (const el of unsavedRoots) if (!el.isConnected) unsavedRoots.delete(el);
  return holds > 0 || dirty.size > 0 || unsavedRoots.size > 0 || document.querySelector('dialog[open]') || [...document.querySelectorAll('video')].some(el => el.srcObject?.active);
}
function notice() {
  let el = document.querySelector('[data-app-update]');
  if (!pending) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div'); el.dataset.appUpdate = ''; el.className = 'app-update'; el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = unsafe() ? 'An update is ready. Your current work is safe; it will apply after you finish and save.' : 'Applying the latest update…';
}
function scheduleUpdate() {
  if (!pending || applying) return;
  notice(); clearTimeout(timer); timer = setTimeout(applyUpdate, 1500);
}
async function applyUpdate() {
  if (!pending || applying || document.visibilityState === 'hidden') return;
  if (unsafe()) { notice(); timer = setTimeout(applyUpdate, 2000); return; }
  applying = true;
  try {
    // Do not reload into an old CDN shell or an incompletely uploaded release.
    const response = await fetch(location.href, { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'text/html' } });
    if (!response.ok) return;
    const html = new DOMParser().parseFromString(await response.text(), 'text/html');
    if (html.querySelector('meta[name="piksnic-release"]')?.content !== pending) return;
    const assets = [...html.querySelectorAll('script[type="module"][src],link[rel="stylesheet"][href]')].map(el => el.getAttribute('src') || el.getAttribute('href')).filter(path => path.startsWith('/assets/'));
    if (!assets.length) return;
    const available = await Promise.all(assets.map(async path => {
      const asset = await fetch(path, { cache: 'no-store', credentials: 'same-origin' });
      const type = asset.headers.get('content-type') || '';
      const ok = asset.ok && (/\.css$/.test(path) ? type.includes('text/css') : /javascript/.test(type));
      await asset.body?.cancel(); return ok;
    }));
    // Recheck after the network work: an upload or a new edit may have started.
    if (available.every(Boolean) && !unsafe()) location.reload();
  } catch { /* Offline or a partial rollout: retain the working tab and retry. */ }
  finally { applying = false; if (pending) timer = setTimeout(applyUpdate, 5000); }
}
export async function checkForUpdate() {
  if (checking || BUILD_ID === 'development' || document.visibilityState === 'hidden') return;
  checking = true; lastCheck = Date.now();
  try {
    const response = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return;
    const { release } = await response.json();
    if (!/^[a-f0-9]{32}$/.test(release)) return;
    pending = release === BUILD_ID ? '' : release;
    notice(); scheduleUpdate();
  } catch { /* A failed version check must never end a session. */ }
  finally { checking = false; }
}
export function startUpdates() {
  document.documentElement.dataset.release = BUILD_ID;
  const remember = event => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || el.readOnly || el.disabled) return;
    if (!dirty.has(el)) {
      const initial = el.type === 'checkbox' || el.type === 'radio' ? String(el.defaultChecked) : el instanceof HTMLSelectElement ? [...el.options].find(o => o.defaultSelected)?.value ?? el.options[0]?.value ?? '' : el.defaultValue ?? '';
      dirty.set(el, initial);
    }
    scheduleUpdate();
  };
  document.addEventListener('input', remember, true);
  document.addEventListener('change', remember, true);
  window.addEventListener('focus', checkForUpdate);
  window.addEventListener('pageshow', checkForUpdate);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkForUpdate(); scheduleUpdate(); } });
  window.addEventListener('vite:preloadError', () => { checkForUpdate(); });
  window.addEventListener('unhandledrejection', event => { if (/dynamically imported module|Loading chunk|Failed to fetch.*module/i.test(event.reason?.message || '')) checkForUpdate(); });
  setInterval(checkForUpdate, 60000);
  document.addEventListener('click', () => { if (Date.now() - lastCheck > 15000) checkForUpdate(); });
  checkForUpdate();
}
