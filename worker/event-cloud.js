// Piksnic Event Cloud: pack list, reservations and the live event.
// Payment is still manual: a reservation waits as 'awaiting_payment' (price from the shared pack list,
// never the request) until a piksnic admin confirms it. Confirming creates the event (a project with
// its own photo allowance, guest uploads on) in the photographer's studio. Extensions are requested
// from the event and confirmed the same way. Reminders go out 14, 3 and 1 days before expiry.
import { EVENT_CLOUD, ecPack, ecMonths } from '../src/app/event-cloud.js';
import { addMonths } from './packages.js';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => Number(n).toLocaleString('en-IN');
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const adminEmails = (env) => String(env.ADMIN_EMAILS || 'vivekwanpartiwar@gmail.com,piksnic@gmail.com').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean);
const isAdmin = (env, user) => !!user && !user.visitor && adminEmails(env).includes(String(user.email || '').toLowerCase());
const DAY = 86400000;

async function mail(h, env, to, subject, heading, lines, button) {
  if (!h.mailOn(env) || !to?.length) return;
  const html = h.emailLayout({ heading, lines, button }), text = [heading, ...lines.map((l) => l.replace(/<[^>]+>/g, '')), button?.url || ''].join('\n\n');
  for (const address of to) {
    try { await h.sendEmail(env, { to: address, subject, html, text }); } catch (e) { console.error('event cloud mail', e); }
  }
}

// Event Cloud status for one project (used by the studio panel and tests).
export async function cloudStatus(env, wid) {
  const w = await env.DB.prepare('SELECT id, cloud_pack, guest_uploads FROM weddings WHERE id = ?').bind(wid).first();
  if (!w?.cloud_pack) return null;
  const p = await env.DB.prepare('SELECT * FROM event_packages WHERE wedding_id = ?').bind(wid).first();
  const c = await env.DB.prepare(`SELECT COUNT(*) AS used, SUM(uploader_user_id IS NOT NULL) AS guest_photos,
    COUNT(DISTINCT uploader_user_id) AS guest_uploaders FROM photos WHERE wedding_id = ?`).bind(wid).first();
  const pending = await env.DB.prepare("SELECT id, months, created_at FROM event_cloud_requests WHERE wedding_id = ? AND kind = 'extend' AND status = 'awaiting_payment' ORDER BY id DESC LIMIT 1").bind(wid).first();
  const expires = p?.expires_at || '';
  const left = expires ? Math.ceil((Date.parse(expires) - Date.now()) / DAY) : 0;
  return {
    name: EVENT_CLOUD.name, pack: w.cloud_pack, photo_limit: p?.photo_limit || 0, used: c.used || 0,
    guest_photos: c.guest_photos || 0, guest_uploaders: c.guest_uploaders || 0, guest_uploads: !!w.guest_uploads,
    expires_at: expires, active: left > 0, days_left: Math.max(0, left), pending_extend: pending || null,
  };
}

async function confirmRequest(env, req, user, id, h) {
  const r = await env.DB.prepare('SELECT * FROM event_cloud_requests WHERE id = ?').bind(id).first();
  h.need(r, 404, 'Reservation not found');
  h.need(r.status === 'awaiting_payment', 409, 'This reservation is already handled.');
  const origin = h.siteOrigin(req, env);
  if (r.kind === 'extend') {
    const p = await env.DB.prepare('SELECT * FROM event_packages WHERE wedding_id = ?').bind(r.wedding_id).first();
    h.need(p, 404, 'Event not found');
    const now = new Date().toISOString();
    const expires = addMonths(p.expires_at > now ? p.expires_at : now, r.months);
    const done = await env.DB.batch([
      env.DB.prepare("UPDATE event_cloud_requests SET status = 'active', confirmed_at = datetime('now') WHERE id = ? AND status = 'awaiting_payment'").bind(id),
      env.DB.prepare("UPDATE event_packages SET expires_at = ?, months = months + ?, reminded = '' WHERE wedding_id = ? AND changes() = 1").bind(expires, r.months, r.wedding_id),
      env.DB.prepare("INSERT INTO package_payments (wedding_id, amount, months, reference, paid_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1").bind(r.wedding_id, r.price, r.months, `event-cloud #${id}`),
    ]);
    h.need(done[1].meta.changes, 409, 'This reservation changed. Refresh and try again.');
    await mail(h, env, isEmail(r.contact) ? [r.contact] : [], 'Your Event Cloud is extended', 'Your event has more time',
      [`Your Event Cloud now stays open until ${escHtml(new Date(expires).toDateString())}.`], { label: 'Open the event', url: `${origin}/studio/weddings/${r.wedding_id}` });
    return { ok: true, wedding_id: r.wedding_id, expires_at: expires };
  }
  // A new event belongs to a photographer's studio: the account that reserved, or the reservation email.
  let owner = r.user_id ? await env.DB.prepare("SELECT id, email, name, studio_id FROM users WHERE id = ? AND role = 'photographer' AND studio_id IS NOT NULL").bind(r.user_id).first() : null;
  if (!owner && isEmail(r.contact)) owner = await env.DB.prepare("SELECT id, email, name, studio_id FROM users WHERE lower(email) = ? AND role = 'photographer' AND studio_id IS NOT NULL").bind(r.contact.toLowerCase()).first();
  h.need(owner, 409, `No piksnic photographer account uses ${r.contact} yet. Ask them to sign up with that email, then confirm again.`);
  const pack = ecPack(r.pack);
  h.need(pack, 400, 'This pack is no longer offered.');
  let code = h.randomCode();
  for (let i = 0; i < 5 && (await env.DB.prepare('SELECT 1 FROM weddings WHERE guest_code = ?').bind(code).first()); i++) code = h.randomCode();
  const title = clean(r.studio || `${r.name}'s event`, 80);
  const w = await env.DB.prepare(`INSERT INTO weddings (studio_id, couple, start_date, end_date, client_name, invite_token, guest_code, gallery_token, kind, cloud_pack, guest_uploads)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Event', ?, 1) RETURNING id`)
    .bind(owner.studio_id, title, r.event_date, r.event_date, clean(r.name, 80), h.randomHex(16), code, h.randomHex(12), pack.id).first();
  const months = r.months + r.bonus_months;
  const expires = addMonths(new Date().toISOString(), months);
  const done = await env.DB.batch([
    env.DB.prepare("UPDATE event_cloud_requests SET status = 'active', confirmed_at = datetime('now'), wedding_id = ?, user_id = COALESCE(user_id, ?) WHERE id = ? AND status = 'awaiting_payment'").bind(w.id, owner.id, id),
    env.DB.prepare('INSERT INTO event_packages (wedding_id, name, photo_limit, months, amount, expires_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1')
      .bind(w.id, `${EVENT_CLOUD.name} · ${inr(pack.photos)} photos`, r.photos, months, r.price, expires),
    env.DB.prepare("INSERT INTO package_payments (wedding_id, amount, months, reference, paid_at) SELECT ?, ?, ?, ?, datetime('now') WHERE changes() = 1").bind(w.id, r.price, months, `event-cloud #${id}`),
  ]);
  if (!done[0].meta.changes) { // Confirmed twice at the same moment: drop the duplicate project.
    await env.DB.prepare('DELETE FROM weddings WHERE id = ?').bind(w.id).run();
    h.need(false, 409, 'This reservation is already handled.');
  }
  await h.ensureLinks(env, 'w.id = ?', w.id);
  await mail(h, env, [owner.email], 'Your Event Cloud is live', 'Your Event Cloud is ready',
    [`Hi ${escHtml(owner.name || r.name)}, your ${inr(r.photos)}-photo Event Cloud is live for ${months} months, until ${escHtml(new Date(expires).toDateString())}.`,
      'Open the event to upload photos, print the guest QR code and share the guest key. Guests can add their own photos and find themselves with a selfie.'],
    { label: 'Open the event', url: `${origin}/studio/weddings/${w.id}` });
  return { ok: true, wedding_id: w.id, expires_at: expires };
}

export async function eventCloudRoute(req, env, user, path, h) {
  const { need, json, body, rateLimit, clientIp, HttpError } = h;
  const m = req.method;
  if (path === '/event-cloud' && m === 'GET') {
    return json({ name: EVENT_CLOUD.name, paid_months: EVENT_CLOUD.paidMonths, bonus_months: EVENT_CLOUD.bonusMonths, packs: EVENT_CLOUD.packs, payments: 'pending' });
  }
  if (path === '/event-cloud/reserve' && m === 'POST') {
    await rateLimit(env, 'event-cloud-ip:' + clientIp(req), 10, 3600, HttpError, 'Too many requests from this network. Please try again later.');
    const b = await body(req);
    const pack = ecPack(String(b.pack || ''));
    need(pack, 400, 'Please choose an Event Cloud pack.');
    const name = clean(b.name, 80), contact = clean(b.contact, 120);
    need(name && contact, 400, 'Please add your name and email or phone.');
    const date = clean(b.event_date, 10);
    need(!date || /^\d{4}-\d{2}-\d{2}$/.test(date), 400, 'Please pick a valid event date.');
    const uid = user && !user.visitor ? user.id : null;
    const row = await env.DB.prepare(`INSERT INTO event_cloud_requests (pack, photos, price, months, bonus_months, name, contact, studio, event_date, message, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, status`)
      .bind(pack.id, pack.photos, pack.price, EVENT_CLOUD.paidMonths, EVENT_CLOUD.bonusMonths, name, contact, clean(b.studio, 120), date, clean(b.message, 2000), uid).first();
    const origin = h.siteOrigin(req, env);
    await mail(h, env, adminEmails(env), `New Event Cloud reservation #${row.id}`, 'New Event Cloud reservation',
      [`<b>${escHtml(name)}</b> (${escHtml(contact)}) reserved ${inr(pack.photos)} photos for ₹${inr(pack.price)}.`, `Event date: ${escHtml(date || 'not given')}. ${escHtml(clean(b.message, 300))}`],
      { label: 'Confirm in the dashboard', url: `${origin}/studio` });
    if (isEmail(contact)) await mail(h, env, [contact], 'Your Event Cloud reservation', 'We have your reservation',
      [`Hi ${escHtml(name)}, thank you for reserving ${inr(pack.photos)} photos (₹${inr(pack.price)}, ${ecMonths()} months).`,
        'We will send payment details shortly. As soon as payment is confirmed, your event appears in your piksnic dashboard. Use this same email for your photographer account.'],
      { label: 'Open piksnic', url: `${origin}/studio` });
    return json({ ok: true, id: row.id, status: row.status, pack: pack.id, photos: pack.photos, price: pack.price, months: ecMonths() });
  }
  if (path === '/event-cloud/requests' && m === 'GET') {
    need(user && !user.visitor, 401, 'Please log in');
    const admin = isAdmin(env, user);
    const { results } = admin
      ? await env.DB.prepare('SELECT * FROM event_cloud_requests ORDER BY status != \'awaiting_payment\', id DESC LIMIT 200').all()
      : await env.DB.prepare('SELECT * FROM event_cloud_requests WHERE user_id = ? OR lower(contact) = ? ORDER BY id DESC LIMIT 50').bind(user.id, String(user.email || '').toLowerCase()).all();
    return json({ admin, requests: results });
  }
  let r;
  if ((r = path.match(/^\/event-cloud\/requests\/(\d+)\/(confirm|cancel)$/)) && m === 'POST') {
    need(isAdmin(env, user), 404, 'Not found');
    if (r[2] === 'cancel') {
      await env.DB.prepare("UPDATE event_cloud_requests SET status = 'cancelled' WHERE id = ? AND status = 'awaiting_payment'").bind(+r[1]).run();
      return json({ ok: true });
    }
    return json(await confirmRequest(env, req, user, +r[1], h));
  }
  if ((r = path.match(/^\/weddings\/(\d+)\/event-cloud(\/extend)?$/))) {
    const w = await h.ownWedding(env, user, +r[1]);
    need(w.cloud_pack, 404, 'This project is not an Event Cloud event.');
    if (!r[2] && m === 'GET') return json(await cloudStatus(env, w.id));
    if (!r[2] && m === 'PATCH') {
      const b = await body(req);
      await env.DB.prepare('UPDATE weddings SET guest_uploads = ? WHERE id = ?').bind(b.guest_uploads ? 1 : 0, w.id).run();
      return json(await cloudStatus(env, w.id));
    }
    if (r[2] && m === 'POST') {
      const b = await body(req);
      const months = [1, 3].includes(b.months) ? b.months : 0;
      need(months, 400, 'Choose 1 or 3 more months.');
      const pending = await env.DB.prepare("SELECT 1 FROM event_cloud_requests WHERE wedding_id = ? AND kind = 'extend' AND status = 'awaiting_payment'").bind(w.id).first();
      need(!pending, 409, 'An extension request is already waiting.');
      const pack = ecPack(w.cloud_pack) || { photos: 0 };
      const row = await env.DB.prepare(`INSERT INTO event_cloud_requests (kind, pack, photos, price, months, bonus_months, name, contact, studio, user_id, wedding_id)
        VALUES ('extend', ?, ?, 0, ?, 0, ?, ?, ?, ?, ?) RETURNING id`).bind(w.cloud_pack, pack.photos, months, clean(user.name, 80) || 'Photographer', clean(user.email, 120), clean(w.couple, 120), user.id, w.id).first();
      await mail(h, env, adminEmails(env), `Event Cloud extension request #${row.id}`, 'Extension requested',
        [`${escHtml(user.name || user.email)} asked for ${months} more month${months > 1 ? 's' : ''} on “${escHtml(w.couple)}”.`], { label: 'Confirm in the dashboard', url: `${h.siteOrigin(req, env)}/studio` });
      return json(await cloudStatus(env, w.id));
    }
  }
  return null;
}

// Reminder emails 14, 3 and 1 days before an Event Cloud ends (each sent once per period).
export async function cloudReminders(env, h, force = false) {
  if (!h.mailOn(env)) return 0;
  if (!force) {
    const run = await env.DB.prepare(`INSERT INTO app_state (key, value, updated_at) VALUES ('ec_reminders', '1', datetime('now'))
      ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at WHERE app_state.updated_at <= datetime('now', '-6 hours')`).run();
    if (!run.meta.changes) return 0;
  }
  const now = new Date(), soon = new Date(Date.now() + 14 * DAY);
  const { results } = await env.DB.prepare(`SELECT p.wedding_id, p.expires_at, p.reminded, w.couple, w.client_email, w.studio_id FROM event_packages p
    JOIN weddings w ON w.id = p.wedding_id WHERE w.cloud_pack != '' AND p.expires_at > ? AND p.expires_at <= ?`).bind(now.toISOString(), soon.toISOString()).all();
  let sent = 0;
  for (const p of results) {
    const left = Math.ceil((Date.parse(p.expires_at) - now) / DAY);
    const stage = [1, 3, 14].find((d) => left <= d);
    const done = String(p.reminded || '').split(',').filter(Boolean);
    if (!stage || done.includes(String(stage))) continue;
    const { results: owners } = await env.DB.prepare("SELECT email FROM users WHERE studio_id = ? AND role = 'photographer'").bind(p.studio_id).all();
    const to = [...new Set([...owners.map((o) => o.email), p.client_email].filter(isEmail))];
    await mail(h, env, to, `“${p.couple}” closes in ${left} day${left > 1 ? 's' : ''}`, `Your Event Cloud closes in ${left} day${left > 1 ? 's' : ''}`,
      [`The gallery for “${escHtml(p.couple)}” stays open until ${escHtml(new Date(p.expires_at).toDateString())}. After that guests and hosts can no longer open it.`,
        'Download what you need, or extend the event from its Overview page.'],
      { label: 'Open the event', url: `${env.SITE_URL || 'https://piksnic.com'}/studio/weddings/${p.wedding_id}` });
    await env.DB.prepare('UPDATE event_packages SET reminded = ? WHERE wedding_id = ?').bind([...done, String(stage)].join(','), p.wedding_id).run();
    sent++;
  }
  return sent;
}
