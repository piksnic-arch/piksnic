// Small helpers shared by every page: requests, escaping, formatting, dialogs and messages.
import { holdUpdates } from './updates.js';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(path, { method = 'GET', body, form, headers = {} } = {}) {
  const release = holdUpdates();
  try {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin', cache: 'no-store' };
  if (form) opts.body = form;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  let res;
  try { res = await fetch('/api' + path, opts); } catch { throw new ApiError(0, 'No internet connection. Please try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'Something went wrong');
  return data;
  } finally { release(); }
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const rupees = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const parseDate = (s) => (s ? new Date(s + 'T00:00:00') : null);
export function fmtDate(s, withDay = false) {
  const d = parseDate(s);
  if (!d || isNaN(d)) return '';
  return `${withDay ? DAYS[d.getDay()] + ', ' : ''}${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
export function fmtRange(a, b) {
  if (!a) return 'Date not set';
  if (!b || a === b) return fmtDate(a);
  const da = parseDate(a), db = parseDate(b);
  if (da.getMonth() === db.getMonth() && da.getFullYear() === db.getFullYear()) return `${da.getDate()}–${fmtDate(b)}`;
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}
export function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
export const today = () => new Date().toISOString().slice(0, 10);
export const daysFromToday = (s) => Math.round((parseDate(s) - parseDate(today())) / 864e5);
export const initials = (n) => String(n || '?').split(/[\s&]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

// Opens a dialog. `render(close)` returns the inner HTML; `bind(dialog, close)` wires it up.
export function modal({ title, html, onSubmit, submitLabel = 'Save', wide = false, onOpen }) {
  const d = document.createElement('dialog');
  d.className = 'modal' + (wide ? ' wide' : '');
  d.setAttribute('aria-label', title);
  d.innerHTML = `<form method="dialog" novalidate>
    <header><h3>${esc(title)}</h3><button type="button" class="x" aria-label="Close" data-close>×</button></header>
    <div class="modal-body">${html}</div>
    ${onSubmit ? `<footer><p class="form-error" role="alert"></p><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn dark" type="submit">${esc(submitLabel)}</button></footer>` : ''}
  </form>`;
  document.body.append(d);
  // Fade out (150 ms, see dialog.modal.closing in app.css), then remove; instant when motion is reduced.
  const close = () => {
    if (d.classList.contains('closing')) return;
    if (!d.open || matchMedia('(prefers-reduced-motion: reduce)').matches) { d.close(); d.remove(); return; }
    d.classList.add('closing'); d.style.pointerEvents = 'none';
    setTimeout(() => { d.close(); d.remove(); }, 150);
  };
  d.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === d) close(); });
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  const form = d.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return;
    const btn = form.querySelector('[type=submit]');
    const err = form.querySelector('.form-error');
    err.textContent = '';
    btn.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      const keep = await onSubmit(data, form);
      if (keep !== false) close();
    } catch (ex) {
      err.textContent = ex.message;
    } finally { btn.disabled = false; }
  });
  d.showModal();
  onOpen?.(d, close);
  d.querySelector('input,select,textarea')?.focus();
  return { dialog: d, close };
}

export function confirmBox(message, okLabel = 'Yes, continue') {
  return new Promise((resolve) => {
    let done = false;
    const { dialog } = modal({
      title: 'Are you sure?', html: `<p class="lead">${esc(message)}</p>`, submitLabel: okLabel,
      onSubmit: () => { done = true; resolve(true); },
    });
    dialog.addEventListener('close', () => { if (!done) resolve(false); });
  });
}

export async function copyText(text, label = 'Link copied') {
  try { await navigator.clipboard.writeText(text); toast(label); }
  catch {
    const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select();
    document.execCommand('copy'); t.remove(); toast(label);
  }
}

export const waLink = (phone, text) => {
  const p = String(phone || '').replace(/\D/g, '');
  const num = p.length === 10 ? '91' + p : p;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
};

export const field = (label, name, { type = 'text', value = '', required = false, placeholder = '', attrs = '' } = {}) =>
  `<label class="field"><span>${esc(label)}</span><input type="${type}" name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${attrs} /></label>`;

export const statusLabel = { booked: 'Booked', shot: 'Shot', editing: 'Editing', delivered: 'Delivered' };

// piksnic logo: cloud icon (figure knocked out, takes the text colour) + wordmark.
let logoN = 0;
export function logoHtml(cls = '') {
  const id = 'pkm' + ++logoN;
  return `<span class="pk-logo ${cls}"><svg class="pk-icon" viewBox="210 365 835 520" aria-hidden="true"><mask id="${id}"><g fill="#fff"><circle cx="380" cy="715" r="163"/><circle cx="500" cy="527" r="153"/><circle cx="757" cy="590" r="150"/><circle cx="870" cy="713" r="165"/><rect x="380" y="600" width="490" height="278"/></g><g fill="#000"><circle cx="502" cy="512" r="92"/><path d="M330 757a130 130 0 0 1 130-130h80a150 150 0 0 1 100 40v155H385a55 55 0 0 1-55-55z"/></g><circle cx="675" cy="752" r="108" fill="#fff"/><path d="M675 700v105M622 752h105" stroke="#000" stroke-width="36" stroke-linecap="round"/></mask><rect x="210" y="365" width="835" height="520" fill="currentColor" mask="url(#${id})"/></svg><span class="pk-word">piksnic</span></span>`;
}
