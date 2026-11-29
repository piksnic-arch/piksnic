// Piksnic Event Cloud: pack list and reservations. Payment is pending: a reservation is stored as
// 'awaiting_payment' with the price taken from the shared pack list, never from the request.
import { EVENT_CLOUD, ecPack } from '../src/app/event-cloud.js';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

export async function eventCloudRoute(req, env, user, path, { need, json, body, rateLimit, clientIp, HttpError }) {
  if (path === '/event-cloud' && req.method === 'GET') {
    return json({ name: EVENT_CLOUD.name, paid_months: EVENT_CLOUD.paidMonths, bonus_months: EVENT_CLOUD.bonusMonths, packs: EVENT_CLOUD.packs, payments: 'pending' });
  }
  if (path === '/event-cloud/reserve' && req.method === 'POST') {
    await rateLimit(env, 'event-cloud-ip:' + clientIp(req), 10, 3600, HttpError, 'Too many requests from this network. Please try again later.');
    const b = await body(req);
    const pack = ecPack(String(b.pack || ''));
    need(pack, 400, 'Please choose an Event Cloud pack.');
    const name = clean(b.name, 80), contact = clean(b.contact, 120);
    need(name && contact, 400, 'Please add your name and email or phone.');
    const date = clean(b.event_date, 10);
    need(!date || /^\d{4}-\d{2}-\d{2}$/.test(date), 400, 'Please pick a valid event date.');
    const row = await env.DB.prepare(`INSERT INTO event_cloud_requests (pack, photos, price, months, bonus_months, name, contact, studio, event_date, message, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, status`)
      .bind(pack.id, pack.photos, pack.price, EVENT_CLOUD.paidMonths, EVENT_CLOUD.bonusMonths, name, contact, clean(b.studio, 120), date, clean(b.message, 2000), user?.id ?? null).first();
    return json({ ok: true, id: row.id, status: row.status, pack: pack.id, photos: pack.photos, price: pack.price, months: EVENT_CLOUD.paidMonths + EVENT_CLOUD.bonusMonths });
  }
  return null;
}
