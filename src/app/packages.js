import { api, esc, rupees, toast, confirmBox } from './ui.js';

export async function photographerPackage(el, wid) {
  const p = await api(`/weddings/${wid}/package`);
  el.innerHTML = `<section class="card"><h3>One-time event package</h3><p class="muted">Set a photo allowance and storage period for this project. No subscription or autopay. Your studio’s own storage and upload limits still apply. Offers are fixed once created.</p>${p ? packageSummary(p) + (p.pending ? `<p>Payment reported: ${esc(p.pending.reference)} · ${rupees(p.pending.amount)}</p><button class="btn dark" data-confirm>Confirm payment received</button>` : '<p class="muted">Your host can pay and report payment from their gallery.</p>') : `<form data-package><label class="field">Package name<input name="name" required maxlength="100" placeholder="Event gallery" /></label><label class="field">Photos<input name="photo_limit" type="number" min="1" max="1000000" value="10000" required /></label><label class="field">Storage duration (months)<input name="months" type="number" min="1" max="120" value="3" required /></label><label class="field">One-time price (₹)<input name="amount" type="number" min="1" max="100000000" required /></label><p class="small muted">Access starts when you confirm payment. At expiry, photos stay stored but host and guest access pauses. Each optional extension buys the same duration at the same price.</p><button class="btn dark">Offer package</button></form>`}</section>`;
  el.querySelector('[data-package]')?.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api(`/weddings/${wid}/package`, { method: 'PUT', body: { name: f.get('name'), photo_limit: +f.get('photo_limit'), months: +f.get('months'), amount: +f.get('amount') } }); toast('One-time package offered'); await photographerPackage(el, wid); }
    catch (ex) { toast(ex.message, 'bad'); }
  });
  el.querySelector('[data-confirm]')?.addEventListener('click', async () => {
    if (!await confirmBox(`Confirm you received ${rupees(p.pending.amount)}? This grants ${p.pending.months} months of access.`, 'Confirm received')) return;
    try { await api(`/weddings/${wid}/package/confirm`, { method: 'POST', body: { payment_id: p.pending.id } }); toast('Payment confirmed; access extended'); await photographerPackage(el, wid); }
    catch (ex) { toast(ex.message, 'bad'); }
  });
}
export function packageSummary(p) {
  return `<h4>${esc(p.name)}</h4><p>${p.photo_limit.toLocaleString('en-IN')} photos · ${p.months} months · ${rupees(p.amount)} one time</p><p><b>${p.active ? 'Active until ' + esc(new Date(p.expires_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })) + ' IST' : p.expires_at ? 'Access expired' : 'Awaiting first payment'}</b></p><p class="small muted">No subscription. No autopay. Renew only when you choose. Expiry pauses access; it does not delete photos.</p>`;
}
export function hostPackage(el, g, refresh) {
  const p = g.package;
  if (!p || !g.host) return;
  const upi = g.upi_id ? `upi://pay?pa=${encodeURIComponent(g.upi_id)}&pn=${encodeURIComponent(g.studio)}&am=${p.amount}&cu=INR&tn=${encodeURIComponent('Gallery package ' + g.wedding_id)}` : '';
  el.innerHTML = `<section class="card">${packageSummary(p)}${p.pending ? '<p>Payment reported. Waiting for your photographer to confirm receipt. Access will not extend until confirmed.</p>' : `<p>${p.active ? 'Extend access' : p.expires_at ? 'Restore access' : 'Activate your package'} with a one-time payment of ${rupees(p.amount)} for ${p.months} months.${p.active ? ' Your remaining time is kept.' : ''}</p>${upi ? `<a class="btn dark" href="${esc(upi)}">Pay once by UPI</a>` : '<p>Contact your photographer for payment instructions.</p>'}<form data-report><label class="field">UPI transaction reference / payment details<input name="reference" maxlength="160" required /></label><button class="btn ghost">I’ve paid — notify photographer</button></form>`}</section>`;
  el.querySelector('[data-report]')?.addEventListener('submit', async e => {
    e.preventDefault(); const button = e.target.querySelector('button'); button.disabled = true;
    try { await api(`/weddings/${g.wedding_id}/package/request`, { method: 'POST', body: { reference: new FormData(e.target).get('reference') } }); await refresh(); }
    catch (ex) { toast(ex.message, 'bad'); button.disabled = false; }
  });
}
