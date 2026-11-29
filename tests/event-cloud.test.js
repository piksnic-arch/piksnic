// Piksnic Event Cloud: pack list and reservations (payment pending). In-memory database, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';
import { EVENT_CLOUD } from '../src/app/event-cloud.js';

function database() {
  const raw = new DatabaseSync(':memory:');
  for (const f of readdirSync(new URL('../migrations/', import.meta.url)).filter((n) => n.endsWith('.sql')).sort()) raw.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
  return { raw, prepare(sql) { const s = raw.prepare(sql); let a = []; return { bind(...v) { a = v; return this; }, async first(c) { const r = s.get(...a); return r ? (c ? r[c] : r) : null; }, async all() { return { results: s.all(...a) }; }, async run() { const r = s.run(...a); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; } }; },
    async batch(st) { const out = []; for (const s of st) out.push(await s.run()); return out; } };
}

test('Event Cloud packs match the offer and reservations store server prices', async (t) => {
  const DB = database(); t.after(() => DB.raw.close());
  DB.raw.exec(`INSERT INTO studios (id,name) VALUES (1,'Studio');
    INSERT INTO users (id,email,name,role,studio_id,password_hash,salt) VALUES (1,'p@test.in','Photo','photographer',1,'x','x');`);
  DB.raw.prepare("INSERT INTO sessions VALUES (?, ?, datetime('now','+1 day'))").run(createHash('sha256').update('tok1').digest('hex'), 1);
  const env = { DB, ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
  const call = (path, { method = 'GET', data, cookie = '', ip = '9.9.9.9' } = {}) => worker.fetch(new Request('https://piksnic.test/api' + path, {
    method, headers: { origin: 'https://piksnic.test', 'content-type': 'application/json', 'cf-connecting-ip': ip, cookie }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);

  // The offer: 3 paid months + 1 free, three one-time packs.
  assert.deepEqual(EVENT_CLOUD.packs.map((p) => [p.photos, p.price]), [[6000, 2499], [8000, 2999], [15000, 4999]]);
  const list = await (await call('/event-cloud')).json();
  assert.equal(list.paid_months, 3); assert.equal(list.bonus_months, 1); assert.equal(list.payments, 'pending'); assert.equal(list.packs.length, 3);

  // Bad input is refused.
  assert.equal((await call('/event-cloud/reserve', { method: 'POST', data: { pack: 'nope', name: 'A', contact: 'a@b.in' } })).status, 400);
  // Retired launch packs are no longer sold.
  for (const old of ['ec10', 'ec25']) assert.equal((await call('/event-cloud/reserve', { method: 'POST', data: { pack: old, name: 'A', contact: 'a@b.in' } })).status, 400);
  assert.equal((await call('/event-cloud/reserve', { method: 'POST', data: { pack: 'ec6', name: '', contact: '' } })).status, 400);
  assert.equal((await call('/event-cloud/reserve', { method: 'POST', data: { pack: 'ec6', name: 'A', contact: 'a@b.in', event_date: '12/12/2026' } })).status, 400);

  // A visitor reserves; a price sent by the browser is ignored.
  const r = await call('/event-cloud/reserve', { method: 'POST', data: { pack: 'ec8', name: 'Asha', contact: 'asha@test.in', studio: 'Asha Films', event_date: '2026-12-20', price: 1 } });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.status, 'awaiting_payment'); assert.equal(out.price, 2999); assert.equal(out.months, 4);
  const row = DB.raw.prepare('SELECT * FROM event_cloud_requests WHERE id = ?').get(out.id);
  assert.equal(row.price, 2999); assert.equal(row.photos, 8000); assert.equal(row.months, 3); assert.equal(row.bonus_months, 1); assert.equal(row.user_id, null);

  // A signed-in photographer's reservation is linked to their account.
  const s = await (await call('/event-cloud/reserve', { method: 'POST', cookie: 'sid=tok1', data: { pack: 'ec15', name: 'Photo', contact: 'p@test.in' } })).json();
  assert.equal(DB.raw.prepare('SELECT user_id, price FROM event_cloud_requests WHERE id = ?').get(s.id).user_id, 1);

  // Requests from another site are refused, and one network is rate limited.
  const foreign = await worker.fetch(new Request('https://piksnic.test/api/event-cloud/reserve', { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: JSON.stringify({ pack: 'ec6', name: 'x', contact: 'y' }) }), env);
  assert.equal(foreign.status, 403);
  let last;
  for (let i = 0; i < 12; i++) last = await call('/event-cloud/reserve', { method: 'POST', ip: '7.7.7.7', data: { pack: 'ec6', name: 'Spam', contact: 's@s.in' } });
  assert.equal(last.status, 429);
});

test('Confirming a reservation creates the live event; guests upload; extensions and reminders', async (t) => {
  const DB = database(); t.after(() => DB.raw.close());
  DB.raw.exec(`INSERT INTO studios (id,name) VALUES (1,'Studio'),(2,'Admin studio');
    INSERT INTO users (id,email,name,role,studio_id,password_hash,salt) VALUES (1,'p@test.in','Photo','photographer',1,'x','x'),
      (2,'piksnic@gmail.com','Admin','photographer',2,'x','x'),(3,'g@test.in','Guest Gita','client',NULL,'x','x');`);
  for (const [tok, id] of [['tp', 1], ['ta', 2], ['tg', 3]]) DB.raw.prepare("INSERT INTO sessions VALUES (?, ?, datetime('now','+1 day'))").run(createHash('sha256').update(tok).digest('hex'), id);
  const mails = [];
  const env = { DB, RESEND_API_KEY: 'test', ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (String(u).includes('resend')) { mails.push(JSON.parse(o.body)); return new Response('{}'); } return realFetch(u, o); };
  t.after(() => { globalThis.fetch = realFetch; });
  const call = (path, { method = 'GET', data, form, cookie = '' } = {}) => worker.fetch(new Request('https://piksnic.test/api' + path, {
    method, headers: { origin: 'https://piksnic.test', 'cf-connecting-ip': '1.1.1.1', cookie, ...(data ? { 'content-type': 'application/json' } : {}) }, body: form || (data ? JSON.stringify(data) : undefined) }), env);

  // Anonymous reservation with the photographer's email: the team and the customer are emailed.
  const res = await (await call('/event-cloud/reserve', { method: 'POST', data: { pack: 'ec6', name: 'Riya', contact: 'p@test.in', studio: 'Riya & Arjun', event_date: '2026-12-20' } })).json();
  assert.ok(mails.some((m) => /New Event Cloud reservation/.test(m.subject)));
  assert.ok(mails.some((m) => m.to.includes('p@test.in')));
  // The photographer sees it waiting; only an admin can confirm.
  const mine = await (await call('/event-cloud/requests', { cookie: 'sid=tp' })).json();
  assert.equal(mine.admin, false); assert.equal(mine.requests[0].status, 'awaiting_payment');
  assert.equal((await call(`/event-cloud/requests/${res.id}/confirm`, { method: 'POST', cookie: 'sid=tp' })).status, 404);
  const all = await (await call('/event-cloud/requests', { cookie: 'sid=ta' })).json();
  assert.equal(all.admin, true);
  const ok = await (await call(`/event-cloud/requests/${res.id}/confirm`, { method: 'POST', cookie: 'sid=ta' })).json();
  assert.ok(ok.wedding_id);
  assert.equal((await call(`/event-cloud/requests/${res.id}/confirm`, { method: 'POST', cookie: 'sid=ta' })).status, 409);
  const w = DB.raw.prepare('SELECT * FROM weddings WHERE id = ?').get(ok.wedding_id);
  assert.equal(w.studio_id, 1); assert.equal(w.cloud_pack, 'ec6'); assert.equal(w.guest_uploads, 1); assert.equal(w.couple, 'Riya & Arjun');
  assert.ok(mails.some((m) => m.subject === 'Your Event Cloud is live'));
  let st = await (await call(`/weddings/${w.id}/event-cloud`, { cookie: 'sid=tp' })).json();
  assert.equal(st.photo_limit, 6000); assert.equal(st.active, true); assert.ok(st.days_left >= 118 && st.days_left <= 124);

  // A guest with the guest key adds a photo; it lands in "Guest photos" with the uploader recorded.
  const link = DB.raw.prepare("SELECT id FROM access_links WHERE wedding_id = ? AND role = 'guest'").get(w.id);
  DB.raw.prepare('INSERT INTO access_grants (link_id, wedding_id, user_id) VALUES (?, ?, 3)').run(link.id, w.id);
  const info = await (await call(`/g/${w.guest_code}`, { cookie: 'sid=tg' })).json();
  assert.equal(info.guest_upload, true);
  const photo = () => { const f = new FormData();
    for (const [key, file] of [['full', '../public/demo/wedding-joke.jpg'], ['thumb', '../public/demo/t/wedding-joke.jpg']]) f.append(key, new Blob([readFileSync(new URL(file, import.meta.url))], { type: 'image/jpeg' }), 'p.jpg');
    f.append('faces', '[]'); f.append('filename', 'mine.jpg'); return f; };
  const up = await call(`/g/${w.guest_code}/upload`, { method: 'POST', form: photo(), cookie: 'sid=tg' });
  assert.equal(up.status, 201);
  const row = DB.raw.prepare('SELECT p.uploader_user_id, p.uploader_name, e.name FROM photos p JOIN events e ON e.id = p.event_id WHERE p.wedding_id = ?').get(w.id);
  assert.equal(row.uploader_user_id, 3); assert.equal(row.uploader_name, 'Guest Gita'); assert.equal(row.name, 'Guest photos');
  st = await (await call(`/weddings/${w.id}/event-cloud`, { cookie: 'sid=tp' })).json();
  assert.equal(st.used, 1); assert.equal(st.guest_photos, 1); assert.equal(st.guest_uploaders, 1);
  // Event Cloud photos do not use the photographer's plan storage.
  const storage = await (await call('/me', { cookie: 'sid=tp' })).json();
  assert.equal(JSON.stringify(storage).includes('"stored_now":1'), false);
  // The photographer can turn guest uploads off.
  await call(`/weddings/${w.id}/event-cloud`, { method: 'PATCH', data: { guest_uploads: false }, cookie: 'sid=tp' });
  assert.equal((await call(`/g/${w.guest_code}/upload`, { method: 'POST', form: photo(), cookie: 'sid=tg' })).status, 403);

  // Extension: requested once, confirmed by an admin, adds the months.
  const before = DB.raw.prepare('SELECT expires_at FROM event_packages WHERE wedding_id = ?').get(w.id).expires_at;
  assert.equal((await call(`/weddings/${w.id}/event-cloud/extend`, { method: 'POST', data: { months: 3 }, cookie: 'sid=tp' })).status, 200);
  assert.equal((await call(`/weddings/${w.id}/event-cloud/extend`, { method: 'POST', data: { months: 1 }, cookie: 'sid=tp' })).status, 409);
  const ext = DB.raw.prepare("SELECT id FROM event_cloud_requests WHERE kind = 'extend'").get();
  await call(`/event-cloud/requests/${ext.id}/confirm`, { method: 'POST', cookie: 'sid=ta' });
  const after = DB.raw.prepare('SELECT expires_at FROM event_packages WHERE wedding_id = ?').get(w.id).expires_at;
  assert.ok(Date.parse(after) - Date.parse(before) > 85 * 86400000);

  // Reminders: an event ending in 2 days gets the 3-day reminder once.
  const { cloudReminders } = await import('../worker/event-cloud.js');
  const launch = await import('../worker/launch.js');
  DB.raw.prepare('UPDATE event_packages SET expires_at = ? WHERE wedding_id = ?').run(new Date(Date.now() + 2 * 86400000).toISOString(), w.id);
  const h = { mailOn: launch.mailOn, sendEmail: launch.sendEmail, emailLayout: launch.emailLayout };
  assert.equal(await cloudReminders(env, h, true), 1);
  assert.equal(await cloudReminders(env, h, true), 0);
  assert.ok(mails.some((m) => /closes in 2 days/.test(m.subject)));
});
