// Event Cloud in the studio: the panel on an event's Overview and the reservations card on the Dashboard.
import { api, esc, toast, confirmBox } from './ui.js';

const n = (x) => Number(x || 0).toLocaleString('en-IN');
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const STATUS = { awaiting_payment: 'Awaiting payment', active: 'Live', cancelled: 'Cancelled' };

export async function cloudPanel(el, wid) {
  const s = await api(`/weddings/${wid}/event-cloud`);
  const pct = s.photo_limit ? Math.min(100, Math.round((s.used / s.photo_limit) * 100)) : 0;
  const ending = s.active && s.days_left <= 14;
  el.innerHTML = `<section class="card ecp">
    <div class="ecp-head"><div><p class="ecp-eyebrow">${esc(s.name)}</p><h3>${n(s.photo_limit)} photos · ${s.active ? `${s.days_left} day${s.days_left === 1 ? '' : 's'} left` : 'Ended'}</h3></div>
      <span class="ecp-badge ${s.active ? (ending ? 'warn' : 'on') : 'off'}">${s.active ? (ending ? 'Ending soon' : 'Live') : 'Ended'}</span></div>
    <div class="ecp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
    <div class="ecp-stats">
      <div><b>${n(s.used)}</b><span>of ${n(s.photo_limit)} photos used</span></div>
      <div><b>${n(s.guest_photos)}</b><span>photos from ${n(s.guest_uploaders)} guest${s.guest_uploaders === 1 ? '' : 's'}</span></div>
      <div><b>${esc(day(s.expires_at))}</b><span>${s.active ? 'open until' : 'closed on'}</span></div>
    </div>
    <label class="ecp-toggle"><input type="checkbox" data-guest-uploads ${s.guest_uploads ? 'checked' : ''} ${s.active ? '' : 'disabled'} />
      <span><b>Guests can add their photos</b><small>Guests use the same QR code and guest key. Their photos appear in a “Guest photos” section, and you can delete any of them in Photos.</small></span></label>
    <div class="ecp-foot">${s.pending_extend
      ? `<p class="muted">Extension of ${s.pending_extend.months} month${s.pending_extend.months > 1 ? 's' : ''} requested. We will confirm it with you shortly.</p>`
      : `<p class="muted">${s.active ? 'Need more time? Reminders are emailed 14, 3 and 1 days before the event closes.' : 'Guests and hosts can no longer open this event. Extend it to reopen.'}</p>
        <div class="btns"><button class="btn sm ghost" data-extend="1">Extend 1 month</button><button class="btn sm ghost" data-extend="3">Extend 3 months</button></div>`}</div>
  </section>`;
  el.querySelector('[data-guest-uploads]')?.addEventListener('change', async (e) => {
    try { await api(`/weddings/${wid}/event-cloud`, { method: 'PATCH', body: { guest_uploads: e.target.checked } }); toast(e.target.checked ? 'Guests can add photos' : 'Guest uploads turned off'); }
    catch (ex) { e.target.checked = !e.target.checked; toast(ex.message, 'bad'); }
  });
  el.querySelectorAll('[data-extend]').forEach((b) => b.addEventListener('click', async () => {
    const months = +b.dataset.extend;
    if (!await confirmBox(`Request ${months} more month${months > 1 ? 's' : ''} for this event? We will send payment details, and the time is added once payment is confirmed.`, 'Request extension')) return;
    try { await api(`/weddings/${wid}/event-cloud/extend`, { method: 'POST', body: { months } }); toast('Extension requested'); await cloudPanel(el, wid); }
    catch (ex) { toast(ex.message, 'bad'); }
  }));
}

// Dashboard: your reservations (and, for piksnic admins, every reservation with Confirm / Cancel).
export async function cloudRequests(el) {
  let d;
  try { d = await api('/event-cloud/requests'); } catch { return; }
  if (!d.requests.length && !d.admin) { el.innerHTML = ''; return; }
  const waiting = d.requests.filter((r) => r.status === 'awaiting_payment').length;
  el.innerHTML = `<section class="ecr">
    <div class="ecr-head"><h2 class="h2">Event Cloud ${d.admin ? 'reservations' : ''}</h2>${d.admin ? `<span class="muted small">${waiting} waiting for payment</span>` : ''}</div>
    ${d.requests.length ? `<ul class="rows">${d.requests.slice(0, d.admin ? 30 : 10).map((r) => `<li class="row ecr-row">
      <span class="grow"><b>${r.kind === 'extend' ? `Extend “${esc(r.studio)}” by ${r.months} month${r.months > 1 ? 's' : ''}` : `${n(r.photos)} photos · ₹${n(r.price)}`}</b>
        <small>${esc([d.admin ? `${r.name} · ${r.contact}` : r.studio || r.name, r.kind === 'extend' ? '' : r.event_date ? 'event ' + day(r.event_date) : '', 'reserved ' + day(r.created_at.replace(' ', 'T') + 'Z')].filter(Boolean).join(' · '))}</small></span>
      <span class="badge ${r.status === 'active' ? 'done' : r.status === 'cancelled' ? '' : 'doing'}">${STATUS[r.status] || esc(r.status)}</span>
      ${d.admin && r.status === 'awaiting_payment' ? `<span class="btns"><button class="btn sm dark" data-ok="${r.id}">Payment received</button><button class="link" data-no="${r.id}">Cancel</button></span>` : ''}
      ${r.status === 'active' && r.wedding_id && !d.admin ? `<a class="btn sm ghost" href="/studio/weddings/${r.wedding_id}" data-link>Open event</a>` : ''}
    </li>`).join('')}</ul>` : '<p class="muted">No reservations yet.</p>'}
    ${!d.admin && waiting ? '<p class="muted small">We will send payment details. Your event appears here as soon as payment is confirmed.</p>' : ''}
  </section>`;
  el.querySelectorAll('[data-ok]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmBox('Confirm payment received? This starts the event now and emails the photographer.', 'Payment received')) return;
    b.disabled = true;
    try { const r = await api(`/event-cloud/requests/${b.dataset.ok}/confirm`, { method: 'POST' }); toast(r.wedding_id ? 'Event Cloud is live' : 'Confirmed'); await cloudRequests(el); }
    catch (ex) { toast(ex.message, 'bad'); b.disabled = false; }
  }));
  el.querySelectorAll('[data-no]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmBox('Cancel this reservation?', 'Cancel reservation')) return;
    try { await api(`/event-cloud/requests/${b.dataset.no}/cancel`, { method: 'POST' }); await cloudRequests(el); }
    catch (ex) { toast(ex.message, 'bad'); }
  }));
}
