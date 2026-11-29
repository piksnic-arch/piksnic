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
