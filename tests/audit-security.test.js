// Isolated security expectations: no network, filesystem database, assets, or production writes.
// Deliberately failing assertions identify regressions; do not convert them into expected bugs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';

function database() {
  const raw = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).filter((n) => n.endsWith('.sql')).sort()) {
    raw.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  }
  const bindValue = (v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v;
  return { raw, prepare(sql) {
    const stmt = raw.prepare(sql); let args = [];
    return {
      bind(...values) { args = values.map(bindValue); return this; },
      async first(column) { const row = stmt.get(...args); return row ? (column ? row[column] : row) : null; },
      async all() { return { results: stmt.all(...args), success: true }; },
      async run() { const result = stmt.run(...args); return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } }; },
    };
  }, async batch(statements) {
    raw.exec('BEGIN');
    try { const out = []; for (const s of statements) out.push(await s.run()); raw.exec('COMMIT'); return out; }
    catch (error) { raw.exec('ROLLBACK'); throw error; }
  } };
}
const sha = (v) => createHash('sha256').update(v).digest('hex');
const descriptor = Buffer.from(new Float32Array(128).fill(0.1).buffer);
function fixture(t) {
  const DB = database(), db = DB.raw;
  t.after(() => db.close());
  db.exec(`
    INSERT INTO studios (id, name) VALUES (1, 'Studio A'), (2, 'Studio B');
    INSERT INTO users (id, email, name, role, studio_id, password_hash, salt) VALUES
      (1, 'owner-a@example.test', 'Owner A', 'photographer', 1, 'unused', '00'),
      (2, 'owner-b@example.test', 'Owner B', 'photographer', 2, 'unused', '00'),
      (3, 'host@example.test', 'Host', 'client', NULL, 'unused', '00'),
      (4, 'guest@example.test', 'Guest', 'client', NULL, 'unused', '00');
    INSERT INTO weddings (id, studio_id, couple, client_user_id, invite_token, guest_code, gallery_token, gallery_on)
      VALUES (1, 1, 'Private A', 3, '${'a'.repeat(32)}', 'CODEA1', '${'a'.repeat(24)}', 1),
             (2, 2, 'Private B', NULL, '${'b'.repeat(32)}', 'CODEB2', '${'b'.repeat(24)}', 1);
    INSERT INTO events (id, wedding_id, name) VALUES (1, 1, 'Allowed'), (2, 1, 'Restricted'), (3, 2, 'Other tenant');
    INSERT INTO photos (id, wedding_id, event_id, filename) VALUES (1, 1, 1, 'allowed.jpg'), (2, 1, 2, 'restricted.jpg'), (3, 2, 3, 'other.jpg');
    UPDATE weddings SET cover_photo_id = 1 WHERE id = 1;
    INSERT INTO access_links (id, wedding_id, key, role, can_select) VALUES
      (1, 1, 'HOST12345678', 'client', 1), (2, 1, 'GUEST1234567', 'guest', 0);
    INSERT INTO access_grants (id, link_id, wedding_id, user_id) VALUES (1, 1, 1, 3), (2, 2, 1, 4);
    INSERT INTO crew (id, studio_id, name) VALUES (1, 1, 'Crew A'), (2, 2, 'Crew B');
    INSERT INTO tasks (id, wedding_id, title) VALUES (1, 1, 'Task A'), (2, 2, 'Task B');
    INSERT INTO payments (id, wedding_id, label, amount) VALUES (1, 1, 'Private amount A', 100), (2, 2, 'Private amount B', 200);
    INSERT INTO calendar_items (id, studio_id, title, date) VALUES (1, 1, 'A', '2026-11-24'), (2, 2, 'B', '2026-11-24');
  `);
  for (const [id, token] of [[1, 'owner-a'], [2, 'owner-b'], [3, 'host'], [4, 'guest']]) {
    db.prepare("INSERT INTO sessions VALUES (?, ?, datetime('now', '+1 day'))").run(sha(token), id);
  }
  for (const id of [1, 2, 3]) for (const kind of ['full', 'thumb']) {
    db.prepare('INSERT INTO photo_blobs VALUES (?, ?, ?)').run(id, kind, Buffer.from(`private-${id}-${kind}`));
  }
  const env = { DB, ASSETS: { fetch() { throw new Error('Unexpected asset access'); } } };
  async function req(path, { token = 'guest', method = 'GET', data, raw, origin = 'https://piksnic.test', contentType, cookie } = {}) {
    const headers = { cookie: cookie ?? (token ? 'sid=' + token : ''), origin };
    if (data !== undefined) headers['content-type'] = contentType || 'application/json';
    if (contentType) headers['content-type'] = contentType;
    return worker.fetch(new Request('https://piksnic.test/api' + path, { method, headers, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)) }), env);
  }
  function seedSelfie() {
    db.prepare("INSERT INTO guests (id, wedding_id, user_id, token_hash, name, consent_at) VALUES (1, 1, 4, 'selfie-hash', 'Guest', datetime('now'))").run();
    db.prepare("INSERT INTO guest_faces (guest_id, label, descriptor) VALUES (1, 'me', ?)").run(descriptor);
    db.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (2, 1, ?)').run(descriptor);
    db.exec('INSERT INTO guest_matches VALUES (1, 2)');
  }
  return { DB, db, env, req, seedSelfie };
}
test('shared media byte limit rejects a video before object storage or credit use', async (t) => {
  const { db, env, req } = fixture(t);
  Object.assign(env, { S3_ENDPOINT: 'https://bucket.invalid', S3_BUCKET: 'test', S3_ACCESS_KEY_ID: 'synthetic', S3_SECRET_ACCESS_KEY: 'synthetic' });
  const before = await (await req('/storage', { token: 'owner-a' })).json();
  db.prepare('UPDATE photos SET full_bytes = ? WHERE id = 1').run(before.quota_bytes - 8);
  const clip = new Uint8Array([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]);
  const r = await req('/weddings/1/videos?format=mp4&title=Clip', { token: 'owner-a', method: 'POST', raw: clip, contentType: 'video/mp4' });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /Storage is full/);
  assert.equal(db.prepare('SELECT uploads_used FROM studios WHERE id = 1').get().uploads_used, before.uploads_used);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM upload_slots').get().n, 0);
});
const gallery = '/gallery/' + 'a'.repeat(24);
const denied = (res, label) => assert.ok([401, 403, 404].includes(res.status), `${label}: expected denial, got ${res.status}`);

test('control: unauthenticated private route families reject access', async (t) => {
  const { req } = fixture(t);
  for (const path of ['/overview', '/photos', '/storage', '/weddings/1', '/weddings/1/photos', '/weddings/1/access', '/photos/1/full', gallery, '/client', '/g/CODEA1', '/g/CODEA1/me', '/g/CODEA1/cover']) denied(await req(path, { token: '' }), path);
});

test('control: other-studio object reads and mutations are denied', async (t) => {
  const { req, db } = fixture(t);
  const cases = [
    ['GET', '/weddings/2'], ['GET', '/weddings/2/photos'], ['GET', '/weddings/2/access'],
    ['PATCH', '/weddings/2'], ['DELETE', '/weddings/2'], ['POST', '/weddings/2/events'],
    ['POST', '/weddings/2/tasks'], ['POST', '/weddings/2/payments'], ['POST', '/weddings/2/photos'],
    ['POST', '/weddings/2/keys'], ['POST', '/weddings/2/access'], ['POST', '/weddings/2/reopen-picks'],
    ['PATCH', '/events/3'], ['DELETE', '/events/3'], ['PATCH', '/crew/2'], ['DELETE', '/crew/2'],
    ['PATCH', '/tasks/2'], ['DELETE', '/tasks/2'], ['PATCH', '/payments/2'], ['DELETE', '/payments/2'],
    ['PATCH', '/calendar/2'], ['GET', '/photos/3/full'], ['DELETE', '/photos/3'],
  ];
  for (const [method, path] of cases) denied(await req(path, { token: 'owner-a', method, ...(method === 'GET' ? {} : { data: {} }) }), `${method} ${path}`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM weddings').get().n, 2);
});

test('control: grant and key revocation deny gallery and original bytes', async (t) => {
  const { req, db } = fixture(t);
  assert.equal((await req('/photos/1/full')).status, 200);
  for (const sql of ["UPDATE access_grants SET revoked_at = datetime('now') WHERE id = 2", "UPDATE access_links SET revoked_at = datetime('now') WHERE id = 2", "UPDATE access_links SET expires_on = '2000-01-01' WHERE id = 2"]) {
    db.exec("UPDATE access_grants SET revoked_at = NULL; UPDATE access_links SET revoked_at = NULL, expires_on = '';");
    db.exec(sql);
    denied(await req(gallery), sql); denied(await req('/photos/1/full'), sql);
  }
});

for (const path of ['/client', '/weddings/1/photos']) test(`revoked linked host must not read legacy ${path}`, async (t) => {
  const { req, db } = fixture(t);
  db.exec("UPDATE access_grants SET revoked_at = datetime('now') WHERE id = 1");
  denied(await req(gallery, { token: 'host' }), 'gallery control');
  const response = await req(path, { token: 'host' });
  denied(response, `${path} after revocation`);
});

test('revoked linked host must not change picks through legacy route', async (t) => {
  const { req, db } = fixture(t);
  db.exec("UPDATE access_grants SET revoked_at = datetime('now') WHERE id = 1");
  const response = await req('/picks/2', { token: 'host', method: 'POST', data: { picked: true } });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM picks').get().n, 0, `revoked host created a pick; HTTP ${response.status}`);
  denied(response, 'revoked host pick');
});

test('revoked linked host must not submit legacy picks or mark payments paid', async (t) => {
  const { req, db } = fixture(t);
  db.exec("INSERT INTO picks (wedding_id, photo_id) VALUES (1, 1); UPDATE access_grants SET revoked_at = datetime('now') WHERE id = 1");
  const paid = await req('/client/payments/1/paid', { token: 'host', method: 'POST' });
  const submitted = await req('/client/picks/submit', { token: 'host', method: 'POST' });
  assert.deepEqual({
    paidStatus: paid.status,
    submitStatus: submitted.status,
    paidAt: db.prepare('SELECT client_marked_paid_at FROM payments WHERE id = 1').get().client_marked_paid_at,
    submittedAt: db.prepare('SELECT picks_submitted_at FROM weddings WHERE id = 1').get().picks_submitted_at,
  }, { paidStatus: 403, submitStatus: 403, paidAt: null, submittedAt: null });
});

test('host section and selection restrictions also apply to legacy picks', async (t) => {
  const { req, db } = fixture(t);
  db.exec("UPDATE access_links SET event_ids = '1', can_select = 0 WHERE id = 1");
  denied(await req(gallery + '/picks', { token: 'host', method: 'POST', data: { ids: [2] } }), 'modern picks control');
  denied(await req('/picks/2', { token: 'host', method: 'POST', data: { picked: true } }), 'restricted legacy pick');
});

test('view-only guest cannot retrieve old selfie results after search permission removal', async (t) => {
  const { req, db, seedSelfie } = fixture(t); seedSelfie();
  db.exec('UPDATE access_links SET can_search = 0 WHERE id = 2');
  denied(await req('/g/CODEA1/search', { method: 'POST', data: { consent: true, descriptor: descriptor.toString('base64') } }), 'new search control');
  denied(await req('/g/CODEA1/me'), 'old biometric results');
});

test('section-restricted selfie search must not return photos from another section', async (t) => {
  const { req, db } = fixture(t);
  db.exec("UPDATE access_links SET event_ids = '1' WHERE id = 2");
  db.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (2, 1, ?)').run(descriptor);
  const response = await req('/g/CODEA1/search', { method: 'POST', data: { consent: true, descriptor: descriptor.toString('base64') } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.ok(!result.photos.some((p) => p.id === 2), 'selfie search returned restricted photo 2');
});

test('section restriction must not be bypassed by an existing selfie match', async (t) => {
  const { req, db, seedSelfie } = fixture(t); seedSelfie();
  db.exec("UPDATE access_links SET event_ids = '1' WHERE id = 2");
  denied(await req('/photos/2/full'), 'matched restricted original');
});

test('original bytes must not be returned when downloads are disabled', async (t) => {
  const { req, db } = fixture(t);
  db.exec('UPDATE access_links SET can_download = 0 WHERE id = 2; UPDATE weddings SET gallery_download = 0 WHERE id = 1');
  denied(await req('/photos/1/full?download=1'), 'download query control');
  const response = await req('/photos/1/full');
  const bytes = await response.text();
  assert.notEqual(bytes, 'private-1-full', `clean original returned with HTTP ${response.status} without download query`);
});

test('repeated sharing keeps the same key and existing guest access', async (t) => {
  const { req, db } = fixture(t);
  const original = db.prepare('SELECT key, key_version FROM access_links WHERE id = 2').get();
  const count = db.prepare('SELECT COUNT(*) n FROM access_links').get().n;
  for (let i = 0; i < 3; i++) {
    const response = await req('/weddings/1/keys', { token: 'owner-a', method: 'POST', data: { role: 'guest' } });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).key, original.key);
  }
  assert.deepEqual(db.prepare('SELECT key, key_version FROM access_links WHERE id = 2').get(), original);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM access_links').get().n, count);
  assert.equal((await req(gallery)).status, 200);
});

test('regenerated key must let an existing guest re-enter using the new key', async (t) => {
  const { req } = fixture(t);
  const response = await req('/access-links/2', { token: 'owner-a', method: 'PATCH', data: { regenerate: true } });
  assert.equal(response.status, 200); const { key } = await response.json();
  denied(await req(gallery), 'old grant revoked');
  const joined = await req('/enter', { method: 'POST', data: { role: 'guest', key } });
  assert.equal(joined.status, 201, await joined.text());
});

test('write endpoints must reject foreign Origin even with JSON in a simple text/plain request', async (t) => {
  const { req, db } = fixture(t);
  const response = await req('/weddings', { token: 'owner-a', method: 'POST', origin: 'https://evil.piksnic.test', contentType: 'text/plain', data: { couple: 'CSRF-created' } });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM weddings WHERE couple = 'CSRF-created'").get().n, 0, `foreign-origin write succeeded; HTTP ${response.status}`);
  assert.equal(response.status, 403);
});

test('uploads reject non-image bytes before spending allowance', async (t) => {
  const { req, db } = fixture(t);
  const form = new FormData();
  for (const kind of ['full', 'thumb']) form.set(kind, new Blob(['<html>not a JPEG</html>'], { type: 'text/html' }), kind + '.html');
  const response = await req('/weddings/1/photos', { token: 'owner-a', method: 'POST', raw: form });
  assert.ok([400, 415].includes(response.status), `non-image upload accepted with HTTP ${response.status}`);
  assert.equal(db.prepare('SELECT uploads_used FROM studios WHERE id = 1').get().uploads_used, 0);
});

test('control: selfie consent, descriptor size and finite values are validated', async (t) => {
  const { req, db } = fixture(t);
  for (const data of [
    { consent: false, descriptor: descriptor.toString('base64') },
    { consent: true, descriptor: Buffer.alloc(4).toString('base64') },
    { consent: true, descriptor: Buffer.from(new Float32Array(128).fill(NaN).buffer).toString('base64') },
  ]) assert.equal((await req('/g/CODEA1/search', { method: 'POST', data })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_faces').get().n, 0);
});

test('malformed JSON values produce controlled 400 rather than 500', async (t) => {
  const { req } = fixture(t);
  const response = await req('/weddings', { token: 'owner-a', method: 'POST', data: null });
  assert.equal(response.status, 400);
});

test('access key max_uses is enforced atomically for concurrent new accounts', async (t) => {
  const { req, db } = fixture(t);
  db.exec('DELETE FROM access_grants WHERE link_id = 2; UPDATE access_links SET max_uses = 1 WHERE id = 2');
  const options = { method: 'POST', data: { role: 'guest', key: 'GUEST1234567' } };
  const responses = await Promise.all([req('/enter', { ...options, token: 'guest' }), req('/enter', { ...options, token: 'host' })]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM access_grants WHERE link_id = 2').get().n, 1, `one-use key accepted concurrent requests: ${responses.map((r) => r.status).join(', ')}`);
});

test('control: SQL-like input stays data and other-tenant access keys stay private', async (t) => {
  const { req, db } = fixture(t);
  const value = "Robert'); DROP TABLE weddings; --";
  assert.equal((await req('/weddings', { token: 'owner-a', method: 'POST', data: { couple: value } })).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM weddings').get().n, 3);
  denied(await req('/access-links/1', { token: 'owner-b', method: 'PATCH', data: { regenerate: true } }), 'other tenant link');
  denied(await req('/access-grants/1', { token: 'owner-b', method: 'PATCH', data: { revoked: true } }), 'other tenant grant');
});

test('deleted photos keep their files for 30 days, restore only for the owner, then purge', async (t) => {
  const { req, db, env } = fixture(t);
  Object.assign(env, { S3_ENDPOINT: 'https://storage.example.test', S3_BUCKET: 'audit', S3_ACCESS_KEY_ID: 'synthetic-audit-id', S3_SECRET_ACCESS_KEY: 'synthetic-audit-secret' });
  db.exec("UPDATE photos SET blob_key = 'photos/audit/1', full_bytes = 10, thumb_bytes = 5 WHERE id = 1");
  db.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (1, 1, ?)').run(descriptor);
  db.exec('INSERT INTO picks (wedding_id, photo_id) VALUES (1, 1)');
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let requests = 0;
  globalThis.fetch = async () => { requests++; return new Response('<DeleteResult/>', { status: 200 }); };
  assert.equal((await req('/photos/1', { token: 'owner-a', method: 'DELETE' })).status, 200);
  assert.equal(db.prepare('SELECT id FROM photos WHERE id = 1').get(), undefined);
  assert.equal(requests, 0, 'files stay in the bucket while the photo is in Recently deleted');
  const trash = await (await req('/weddings/1/trash', { token: 'owner-a' })).json();
  assert.equal(trash.length, 1); assert.equal(trash[0].filename, 'allowed.jpg');
  denied(await req('/weddings/1/trash', { token: 'owner-b' }), 'other tenant trash');
  denied(await req('/weddings/1/trash/restore', { token: 'owner-b', method: 'POST', data: { ids: [trash[0].id] } }), 'other tenant restore');
  assert.equal((await (await req('/weddings/1/trash/restore', { token: 'owner-a', method: 'POST', data: { ids: [trash[0].id] } })).json()).restored, 1);
  const back = db.prepare('SELECT blob_key, full_bytes, event_id FROM photos WHERE id = 1').get();
  assert.deepEqual({ ...back }, { blob_key: 'photos/audit/1', full_bytes: 10, event_id: 1 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM faces WHERE photo_id = 1').get().n, 1, 'face codes restored for selfie search');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM picks WHERE photo_id = 1').get().n, 1, 'client pick restored');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM trash').get().n, 0);
});

test('control: legacy visitor cookie cannot authorize or lend another account a grant', async (t) => {
  const { req, db } = fixture(t); const token = 'c'.repeat(48);
  db.prepare("INSERT INTO access_visitors (link_id, wedding_id, role, name, token_hash) VALUES (1, 1, 'client', 'Host', ?)").run(sha(token));
  denied(await req(gallery, { cookie: 'axs=' + token }), 'visitor alone');
  db.exec("UPDATE access_grants SET revoked_at = datetime('now') WHERE id = 2");
  denied(await req(gallery, { cookie: 'sid=guest; axs=' + token }), 'visitor lending');
});

test('face re-indexing is owner-only, validates codes and clears stale matches atomically', async (t) => {
  const { req, db, seedSelfie } = fixture(t); seedSelfie();
  const data = { faces: [descriptor.toString('base64')] };
  for (const token of ['guest', 'host', 'owner-b', '']) denied(await req('/photos/2/faces', { token, method: 'POST', data }), 're-index permission');
  for (const faces of [['bad'], [Buffer.from(new Float32Array(128).fill(NaN).buffer).toString('base64')], 'not an array']) {
    assert.equal((await req('/photos/2/faces', { token: 'owner-a', method: 'POST', data: { faces } })).status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM faces WHERE photo_id = 2').get().n, 1);
  }
  assert.equal((await req('/photos/2/faces', { token: 'owner-a', method: 'POST', data })).status, 200);
  assert.equal(db.prepare('SELECT face_count FROM photos WHERE id = 2').get().face_count, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_matches').get().n, 0);
});

test('project date validation includes partial updates without altering saved dates', async (t) => {
  const { req, db } = fixture(t);
  db.exec("UPDATE weddings SET start_date = '2026-12-10', end_date = '2026-12-12' WHERE id = 1");
  for (const data of [{ start_date: '2026-12-20' }, { end_date: '2026-12-01' }, { start_date: '2026-12-12', end_date: '2026-12-01' }]) {
    assert.equal((await req('/weddings/1', { token: 'owner-a', method: 'PATCH', data })).status, 400);
    assert.equal(db.prepare('SELECT start_date FROM weddings WHERE id = 1').get().start_date, '2026-12-10');
  }
  assert.equal((await req('/weddings/1', { token: 'owner-a', method: 'PATCH', data: { end_date: '2026-12-15' } })).status, 200);
});

test('taking a new selfie replaces old faces and matches; adding family retains them', async (t) => {
  const { req, db, seedSelfie } = fixture(t); seedSelfie();
  const data = { descriptor: descriptor.toString('base64'), consent: true };
  let r = await req('/g/CODEA1/search', { method: 'POST', data });
  assert.equal(r.status, 200); assert.equal((await r.json()).people, 2);
  r = await req('/g/CODEA1/search', { method: 'POST', data: { ...data, replace: true, descriptor: Buffer.from(new Float32Array(128).fill(10).buffer).toString('base64') } });
  assert.equal(r.status, 200); const result = await r.json(); assert.equal(result.people, 1); assert.deepEqual(result.photos, []);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_faces').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_matches').get().n, 0);
});
