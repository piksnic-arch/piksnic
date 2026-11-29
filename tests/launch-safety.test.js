// Launch safety: password recovery, email, rate limits, sessions, quotation images, originals and backups.
// In-memory database and fake storage/email; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';
import { maintenance } from '../worker/launch.js';

const sha = (v) => createHash('sha256').update(v).digest('hex');
function database() {
  const raw = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).filter((n) => n.endsWith('.sql')).sort()) raw.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  const bindValue = (v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v;
  return { raw, prepare(sql) {
    const stmt = raw.prepare(sql); let args = [];
    return {
      bind(...values) { args = values.map(bindValue); return this; },
      async first(column) { const row = stmt.get(...args); return row ? (column ? row[column] : row) : null; },
      async all() { return { results: stmt.all(...args), success: true }; },
      async run() { const r = stmt.run(...args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    };
  }, async batch(statements) {
    raw.exec('BEGIN');
    try { const out = []; for (const s of statements) out.push(await s.run()); raw.exec('COMMIT'); return out; }
    catch (e) { raw.exec('ROLLBACK'); throw e; }
  } };
}
async function setup(t, extra = {}) {
  const DB = database(), db = DB.raw;
  t.after(() => db.close());
  const env = { DB, ASSETS: { fetch: async () => new Response('', { status: 404 }) }, ...extra };
  const mails = [], storage = new Map(), calls = [];
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.host === 'api.resend.com') { mails.push(JSON.parse(o.body)); return new Response('{"id":"x"}', { status: 200 }); }
    if (u.host === 'bucket.test') {
      const key = decodeURIComponent(u.pathname.replace(/^\//, ''));
      calls.push(`${o.method} ${key}${o.headers?.['x-amz-copy-source'] ? ' <- ' + o.headers['x-amz-copy-source'] : ''}`);
      if (o.method === 'PUT') {
        const src = o.headers?.['x-amz-copy-source'];
        if (src) { const from = storage.get(decodeURIComponent(src.slice(1))); if (!from) return new Response('', { status: 404 }); storage.set(key, from); }
        else storage.set(key, { body: o.body ? new Uint8Array(o.body instanceof ArrayBuffer ? o.body : await new Response(o.body).arrayBuffer()) : new Uint8Array(), type: o.headers?.['content-type'] });
        return new Response('', { status: 200 });
      }
      if (o.method === 'GET') { const f = storage.get(key); return f ? new Response(f.body, { headers: { 'content-type': f.type || '' } }) : new Response('', { status: 404 }); }
      if (o.method === 'POST' && u.search.includes('delete')) {
        for (const m of String(new TextDecoder().decode(o.body)).matchAll(/<Key>([^<]+)<\/Key>/g)) storage.delete(key + '/' + m[1]);
        return new Response('<DeleteResult/>', { status: 200 });
      }
      if (o.method === 'DELETE') { storage.delete(key); return new Response('', { status: 204 }); }
    }
    throw new Error('Unexpected fetch ' + url);
  };
  const jar = {};
  async function req(path, { as = 'a', method = 'GET', data, form, ip = '1.1.1.1', cookie } = {}) {
    const headers = { origin: 'https://piksnic.test', 'cf-connecting-ip': ip, cookie: cookie ?? (jar[as] ? 'sid=' + jar[as] : '') };
    let body;
    if (form) body = form; else if (data !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(data); }
    const r = await worker.fetch(new Request('https://piksnic.test/api' + path, { method, headers, body }), env, { waitUntil() {} });
    const sid = (r.headers.get('set-cookie') || '').match(/sid=([^;]*)/);
    if (sid) jar[as] = sid[1];
    return r;
  }
  const signup = async (as, email, password = 'first-password-1') => {
    const r = await req('/signup', { as, method: 'POST', data: { role: 'photographer', name: 'Asha', studio: 'Asha Studio', email, password } });
    assert.equal(r.status, 201, await r.clone().text());
  };
  return { db, env, req, jar, mails, storage, calls, signup };
}

test('forgot password: one-time, expiring link by email; new password ends every session', async (t) => {
  const { db, env, req, jar, mails, signup } = await setup(t, { RESEND_API_KEY: 'test', MAIL_FROM: 'piksnic <hello@piksnic.com>' });
  await signup('a', 'asha@example.test');
  assert.equal(mails.length, 1, 'welcome email'); assert.match(mails[0].subject, /Welcome/);
  const phone = jar.a;
  assert.equal((await req('/login', { as: 'b', method: 'POST', data: { email: 'asha@example.test', password: 'first-password-1' } })).status, 200);
  // Unknown email gets the same answer and no email.
  assert.equal((await req('/password/forgot', { as: 'x', method: 'POST', data: { email: 'nobody@example.test' } })).status, 200);
  assert.equal(mails.length, 1);
  assert.equal((await req('/password/forgot', { as: 'x', method: 'POST', data: { email: 'asha@example.test' } })).status, 200);
  assert.equal(mails.length, 2); assert.deepEqual(mails[1].to, ['asha@example.test']);
  const token = mails[1].html.match(/reset-password\?token=([a-f0-9]{64})/)[1];
  assert.ok(!db.prepare('SELECT 1 FROM password_resets WHERE token_hash = ?').get(token), 'only the hash is stored');
  assert.equal((await req('/password/reset', { as: 'x', method: 'POST', data: { token, password: 'short' } })).status, 400);
  const ok = await req('/password/reset', { as: 'x', method: 'POST', data: { token, password: 'brand-new-pass-2' } });
  assert.equal(ok.status, 200); assert.equal((await ok.json()).role, 'photographer');
  assert.equal((await (await req('/me', { as: 'x' })).json()).user.email, 'asha@example.test', 'signed in after reset');
  assert.equal((await (await req('/me', { cookie: 'sid=' + phone })).json()).user, null, 'old devices signed out');
  assert.equal((await req('/password/reset', { as: 'y', method: 'POST', data: { token, password: 'again-new-pass-3' } })).status, 400, 'link works once');
  assert.equal((await req('/login', { as: 'c', method: 'POST', data: { email: 'asha@example.test', password: 'first-password-1' } })).status, 401);
  assert.equal((await req('/login', { as: 'c', method: 'POST', data: { email: 'asha@example.test', password: 'brand-new-pass-2' } })).status, 200);
  // Expired link.
  await req('/password/forgot', { as: 'x', method: 'POST', data: { email: 'asha@example.test' } });
  const t2 = mails.at(-1).html.match(/token=([a-f0-9]{64})/)[1];
  db.exec("UPDATE password_resets SET expires_at = datetime('now', '-1 minute')");
  assert.equal((await req('/password/reset', { as: 'y', method: 'POST', data: { token: t2, password: 'expired-pass-44' } })).status, 400);
  // Cross-site requests are refused.
  const r = await worker.fetch(new Request('https://piksnic.test/api/password/forgot', { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{"email":"asha@example.test"}' }), env, { waitUntil() {} });
  assert.equal(r.status, 403);
});

test('without an email provider: sign-up still works and forgot password says it is unavailable', async (t) => {
  const { req, mails, signup } = await setup(t);
  await signup('a', 'nomail@example.test');
  assert.equal(mails.length, 0);
  assert.equal((await req('/password/forgot', { as: 'x', method: 'POST', data: { email: 'nomail@example.test' } })).status, 503);
  assert.deepEqual(await (await req('/mail/status')).json(), { email: false });
});

test('rate limits: password guessing, key guessing and reset requests', async (t) => {
  const { req, signup } = await setup(t, { RESEND_API_KEY: 'test' });
  await signup('a', 'limit@example.test');
  for (let i = 0; i < 10; i++) assert.equal((await req('/login', { as: 'z', method: 'POST', data: { email: 'limit@example.test', password: 'wrong-' + i }, ip: '9.9.9.' + i })).status, 401);
  const blocked = await req('/login', { as: 'z', method: 'POST', data: { email: 'limit@example.test', password: 'first-password-1' }, ip: '9.9.9.99' });
  assert.equal(blocked.status, 429, 'even the right password waits after 10 wrong ones');
  assert.match((await blocked.json()).error, /minute/);
  // Another email from the same network is still fine until the per-network cap.
  await signup('b', 'other@example.test');
  assert.equal((await req('/login', { as: 'b2', method: 'POST', data: { email: 'other@example.test', password: 'first-password-1' } })).status, 200);
  for (let i = 0; i < 15; i++) assert.equal((await req('/enter', { as: 'b', method: 'POST', data: { role: 'guest', key: 'WRONGKEY' + i } })).status, 403);
  assert.equal((await req('/enter', { as: 'b', method: 'POST', data: { role: 'guest', key: 'WRONGKEY99' } })).status, 429);
  for (let i = 0; i < 3; i++) assert.equal((await req('/password/forgot', { as: 'q', method: 'POST', data: { email: 'limit@example.test' }, ip: '5.5.5.5' })).status, 200);
  assert.equal((await req('/password/forgot', { as: 'q', method: 'POST', data: { email: 'limit@example.test' }, ip: '5.5.5.5' })).status, 429);
});

test('changing the password keeps this device signed in and signs out the others', async (t) => {
  const { req, jar, signup } = await setup(t);
  await signup('a', 'change@example.test');
  await req('/login', { as: 'b', method: 'POST', data: { email: 'change@example.test', password: 'first-password-1' } });
  const other = jar.b;
  assert.equal((await req('/account/password', { as: 'a', method: 'POST', data: { current: 'first-password-1', password: 'second-password-2' } })).status, 200);
  assert.ok((await (await req('/me', { as: 'a' })).json()).user);
  assert.equal((await (await req('/me', { cookie: 'sid=' + other })).json()).user, null);
});

test('quotation photos stop loading once the quotation is no longer shared', async (t) => {
  const { db, req, signup } = await setup(t);
  await signup('a', 'quote@example.test');
  await signup('b', 'intruder@example.test');
  const token = 'f'.repeat(48), share = 'e'.repeat(48);
  const studio = db.prepare("SELECT studio_id FROM users WHERE email = 'quote@example.test'").get().studio_id;
  db.prepare("INSERT INTO quote_images (token, studio_id, mime, data) VALUES (?, ?, 'image/png', ?)").run(token, studio, Buffer.from('png'));
  db.prepare('INSERT INTO quotations (studio_id, document, share_token) VALUES (?, ?, ?)').run(studio, JSON.stringify({ photos: ['/api/quote-images/' + token] }), share);
  assert.equal((await req('/quote-images/' + token, { as: 'anon' })).status, 200, 'shared: clients can see it');
  db.exec('UPDATE quotations SET share_token = NULL');
  assert.equal((await req('/quote-images/' + token, { as: 'anon' })).status, 404, 'unshared: hidden');
  assert.equal((await req('/quote-images/' + token, { as: 'b' })).status, 404, 'other studio: hidden');
  assert.equal((await req('/quote-images/' + token, { as: 'a' })).status, 200, 'owner still sees it');
});

const jpeg = (w = 64, h = 48, pad = 0) => {
  // Minimal JPEG header with an SOF0 frame so the server can read dimensions.
  const head = [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda];
  const b = new Uint8Array(head.length + 8 + pad); b.set(head); b.set([0xff, 0xd9], b.length - 2); return b;
};
test('uploads keep the untouched original for downloads; the gallery uses the display copy', async (t) => {
  const { db, req, storage, signup } = await setup(t, { S3_ENDPOINT: 'https://bucket.test', S3_BUCKET: 'media', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' });
  await signup('a', 'orig@example.test');
  const w = await (await req('/weddings', { as: 'a', method: 'POST', data: { couple: 'Originals' } })).json();
  const original = jpeg(4000, 3000, 5_000_000);
  const form = new FormData();
  form.append('full', new Blob([jpeg(2048, 1536, 1000)], { type: 'image/jpeg' }), 'full.jpg');
  form.append('thumb', new Blob([jpeg(520, 390)], { type: 'image/jpeg' }), 'thumb.jpg');
  form.append('original', new Blob([original], { type: 'image/jpeg' }), 'DSC_0001.JPG');
  form.append('faces', '[]'); form.append('filename', 'DSC_0001.JPG'); form.append('width', '2048'); form.append('height', '1536');
  const up = await req(`/weddings/${w.id}/photos`, { as: 'a', method: 'POST', form });
  assert.equal(up.status, 201, await up.clone().text());
  const { id } = await up.json();
  const row = db.prepare('SELECT blob_key, original_bytes, full_bytes FROM photos WHERE id = ?').get(id);
  assert.equal(row.original_bytes, original.byteLength);
  assert.ok(storage.has(`media/${row.blob_key}-orig`));
  const view = await req(`/photos/${id}/full`, { as: 'a' });
  assert.equal((await view.arrayBuffer()).byteLength, row.full_bytes, 'viewer gets the fast display copy');
  const dl = await req(`/photos/${id}/full?download=1`, { as: 'a' });
  assert.equal(dl.status, 200);
  const bytes = new Uint8Array(await dl.arrayBuffer());
  assert.equal(bytes.byteLength, original.byteLength, 'download is the original');
  assert.match(dl.headers.get('content-disposition'), /DSC_0001\.JPG/);

  // A host with downloads gets the original too, but not once a watermark is on: then only the studio does.
  const sid = db.prepare("SELECT studio_id FROM users WHERE email = 'orig@example.test'").get().studio_id;
  db.prepare('UPDATE weddings SET gallery_on = 1, gallery_download = 1 WHERE id = ?').run(w.id);
  const r = await req('/signup', { as: 'h', method: 'POST', data: { role: 'client', name: 'Host', email: 'host@example.test', password: 'first-password-1', event_name: 'Our wedding', event_kind: 'wedding' } });
  assert.equal(r.status, 201, await r.clone().text());
  await req(`/weddings/${w.id}`, { as: 'a' }); // opening the project creates its keys
  const key = db.prepare("SELECT key FROM access_links WHERE wedding_id = ? AND role = 'client' AND revoked_at IS NULL").get(w.id).key;
  assert.equal((await req('/enter', { as: 'h', method: 'POST', data: { role: 'client', key } })).status, 201);
  const hostDl = async () => new Uint8Array(await (await req(`/photos/${id}/full?download=1`, { as: 'h' })).arrayBuffer()).byteLength;
  assert.equal(await hostDl(), original.byteLength, 'host downloads the original');
  db.prepare('UPDATE studios SET watermark = ?, watermark_v = 1 WHERE id = ?').run(Buffer.from('png'), sid);
  db.prepare('UPDATE weddings SET wm_on = 1 WHERE id = ?').run(w.id);
  assert.equal(await hostDl(), row.full_bytes, 'watermark on: host gets the display copy to stamp, never the clean original');
  const owner = await req(`/photos/${id}/full?download=1`, { as: 'a' });
  assert.equal((await owner.arrayBuffer()).byteLength, original.byteLength, 'studio still downloads the clean original');
});

test('background backups copy photos and the database to the backup bucket and purge the 30-day trash', async (t) => {
  const { db, env, req, storage, calls, signup } = await setup(t, { S3_ENDPOINT: 'https://bucket.test', S3_BUCKET: 'media', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', MAINTENANCE: 'off' });
  await signup('a', 'backup@example.test');
  const w = await (await req('/weddings', { as: 'a', method: 'POST', data: { couple: 'Backups' } })).json();
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const form = new FormData();
    form.append('full', new Blob([jpeg()], { type: 'image/jpeg' }), 'f.jpg'); form.append('thumb', new Blob([jpeg()], { type: 'image/jpeg' }), 't.jpg');
    form.append('faces', '[]'); form.append('filename', `p${i}.jpg`);
    ids.push((await (await req(`/weddings/${w.id}/photos`, { as: 'a', method: 'POST', form })).json()).id);
  }
  // On the live site traffic triggers this in the background; here it runs directly.
  const helpers = { s3: (e, m, k, o = {}) => fetch(`https://bucket.test/${e.S3_BUCKET}/${k}`, { method: m, headers: o.headers || {}, body: o.body }), s3On: () => true,
    s3Delete: async (e, keys) => { for (const k of keys) storage.delete(`${e.S3_BUCKET}/${k}`); } };
  await maintenance(env, helpers, true);
  const key = db.prepare('SELECT blob_key FROM photos WHERE id = ?').get(ids[0]).blob_key;
  assert.ok(storage.has(`piksnic-backups/${key}-full.jpg`) && storage.has(`piksnic-backups/${key}-thumb.jpg`), 'photo copied server-side');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM photos WHERE backed_up = 1').get().n, 2);
  assert.ok([...storage.keys()].some((k) => /^piksnic-backups\/db\/\d{4}-\d{2}-\d{2}\/[a-z_]+\.json\.gz$/.test(k)), 'one database table backed up');
  // Delete one photo, age the trash past 30 days and run again: its files go from both buckets.
  assert.equal((await req('/photos/' + ids[0], { as: 'a', method: 'DELETE' })).status, 200);
  assert.ok(storage.has(`media/${key}-full.jpg`), 'files kept while restorable');
  db.exec("UPDATE trash SET deleted_at = datetime('now', '-31 days')");
  await maintenance(env, helpers, true);
  assert.ok(!storage.has(`media/${key}-full.jpg`) && !storage.has(`piksnic-backups/${key}-full.jpg`), 'purged after 30 days');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM trash WHERE purged_at IS NOT NULL').get().n, 1);
  assert.ok(calls.length > 0);
});

test('security headers on pages and API; the bare domain moves to www', async (t) => {
  const { env } = await setup(t);
  env.ASSETS = { fetch: async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }) };
  const page = await worker.fetch(new Request('https://www.piksnic.com/login'), env, { waitUntil() {} });
  assert.match(page.headers.get('strict-transport-security'), /max-age=31536000/);
  assert.match(page.headers.get('permissions-policy'), /camera=\(self\)/);
  const api = await worker.fetch(new Request('https://www.piksnic.com/api/me'), env, { waitUntil() {} });
  assert.match(api.headers.get('strict-transport-security'), /max-age/);
  const bare = await worker.fetch(new Request('https://piksnic.com/p/abc?x=1'), env);
  assert.equal(bare.status, 301); assert.equal(bare.headers.get('location'), 'https://www.piksnic.com/p/abc?x=1');
});
