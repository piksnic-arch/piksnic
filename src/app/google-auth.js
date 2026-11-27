import { api } from './ui.js';

let scriptReady, pending;
export const pendingGoogle = () => {
  if (pending && Date.now() - pending.created > 9 * 60 * 1000) pending = null;
  return pending;
};
export const clearGoogle = () => { pending = null; };
export const googleSlot = () => '<div class="google-choice"><div class="google-auth" data-google><p class="muted" role="status">Loading Google sign-in…</p></div><div class="auth-divider"><span>or continue with email</span></div></div>';

function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!scriptReady) scriptReady = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    const timer = setTimeout(() => { script.remove(); scriptReady = null; reject(new Error('Google did not load. Please use email and password or try again.')); }, 10000);
    script.onload = () => {
      clearTimeout(timer);
      if (window.google?.accounts?.id) resolve();
      else { scriptReady = null; script.remove(); reject(new Error('Google could not initialize. Please reload or use email and password.')); }
    };
    script.onerror = () => { clearTimeout(timer); scriptReady = null; reject(new Error('Google could not load. Please use email and password.')); };
    document.head.append(script);
  });
  return scriptReady;
}

// Credentials live only in memory while a new photographer completes their studio details.
export async function mountGoogle(app, { onLogin, onNew }) {
  const slot = app.querySelector('[data-google]');
  if (!slot) return;
  try {
    const config = await api('/auth/google/config');
    if (!slot.isConnected) return;
    if (!config.client_id) {
      slot.textContent = 'Google sign-in is not available yet. Use email and password below.';
      return;
    }
    await loadGoogle();
    if (!slot.isConnected) return;
    slot.replaceChildren();
    const status = document.createElement('p');
    status.className = 'muted google-status';
    status.setAttribute('role', 'status');
    const openPage = document.createElement('a');
    openPage.textContent = 'Open this same sign-in page in a new tab';
    openPage.href = location.href;
    openPage.target = '_blank';
    openPage.rel = 'noopener';
    openPage.hidden = true;
    slot.after(status, openPage);
    let popupTimer, busy = false;
    window.google.accounts.id.initialize({
      client_id: config.client_id, nonce: config.nonce, auto_select: false, ux_mode: 'popup',
      callback: async ({ credential }) => {
        clearTimeout(popupTimer);
        if (!slot.isConnected || busy) return;
        const err = app.querySelector('.form-error');
        err.textContent = '';
        status.textContent = 'Signing you in…';
        openPage.hidden = true;
        busy = true;
        try {
          const result = await api('/auth/google', { method: 'POST', body: { credential } });
          if (result.signup_required) {
            pending = { credential, name: result.name, email: result.email, created: Date.now() };
            await onNew(pending);
          } else { clearGoogle(); await onLogin(result); }
        } catch (ex) { err.textContent = ex.message; }
        finally { busy = false; status.textContent = ''; }
      },
    });
    window.google.accounts.id.renderButton(slot, {
      type: 'standard', theme: 'outline', size: 'large', text: 'continue_with',
      shape: 'rectangular', logo_alignment: 'left', locale: 'en',
      width: Math.min(400, Math.max(200, Math.floor(slot.getBoundingClientRect().width))),
      click_listener: () => {
        clearTimeout(popupTimer);
        status.textContent = 'Continue in the Google window. Your place here is saved.';
        openPage.hidden = true;
        popupTimer = setTimeout(() => {
          if (slot.isConnected && !busy) {
            status.textContent = 'No Google window? Allow pop-ups for this site, or open this same page in a new tab to sign in outside the preview. You can also use email below.';
            openPage.hidden = false;
          }
        }, 12000);
      },
    });
  } catch (ex) { if (slot.isConnected) slot.textContent = ex.message; }
}
