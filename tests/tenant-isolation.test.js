// Two brand-new photographers sign up through the real signup route. Studio A fills every kind of data; studio B
// must start empty and must not read, change or delete any of A's data through any numbered API route.
// In-memory database only: no network, no live site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';

const ORIGIN = 'https://piksnic.test';
const SECRET = 'ALPHASECRET';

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

const DB = database(), db = DB.raw;
const env = { DB, ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
const ctx = { waitUntil() {} };
async function call(path, { cookie = '', method = 'GET', data, form } = {}) {
  const headers = { cookie, origin: ORIGIN };
  let body;
  if (form) body = form;
  else if (data !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(data); }
  return worker.fetch(new Request(ORIGIN + '/api' + path, { method, headers, body }), env, ctx);
}
async function signup(tag) {
  const r = await call('/signup', { method: 'POST', data: { role: 'photographer', name: `${tag} Owner`, studio: `${tag} Studio`, email: `${tag.toLowerCase()}@example.test`, password: 'correct horse battery' } });
  assert.equal(r.status, 201, `${tag} signup`);
  return r.headers.get('set-cookie').split(';')[0];
}
const ok = async (r, label) => { const text = await r.text(); assert.ok(r.status < 300, `${label}: HTTP ${r.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null; };
const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations')").all().map((t) => t.name);
const snapshot = () => Object.fromEntries(tables().map((t) => [t, db.prepare(`SELECT rowid AS _r, * FROM "${t}"`).all().map((row) => JSON.stringify(row, (k, v) => v instanceof Uint8Array ? `bytes:${v.length}:${Buffer.from(v).toString('base64').slice(0, 40)}` : v))]));

test('every new photographer gets an empty, separate studio that cannot reach another studio', async () => {
  // ---- Studio A: a real account with every kind of data ----
  const a = await signup('Alpha');
  const wedding = await ok(await call('/weddings', { cookie: a, method: 'POST', data: { couple: `${SECRET} Couple`, city: 'Pune', start_date: '2026-12-10', end_date: '2026-12-11', client_name: `${SECRET} Client`, client_email: 'alpha-client@example.test' } }), 'A wedding');
  const wid = wedding.id;
  await ok(await call(`/weddings/${wid}/events`, { cookie: a, method: 'POST', data: { name: `${SECRET} Haldi`, date: '2026-12-10' } }), 'A event');
  await ok(await call(`/weddings/${wid}/tasks`, { cookie: a, method: 'POST', data: { title: `${SECRET} Task` } }), 'A task');
  await ok(await call(`/weddings/${wid}/payments`, { cookie: a, method: 'POST', data: { label: `${SECRET} Advance`, amount: 50000 } }), 'A payment');
  await ok(await call('/crew', { cookie: a, method: 'POST', data: { name: `${SECRET} Crew`, role: 'Editor' } }), 'A crew');
  await ok(await call('/calendar', { cookie: a, method: 'POST', data: { title: `${SECRET} Shoot`, date: '2026-12-10' } }), 'A calendar');
  await ok(await call('/studio', { cookie: a, method: 'PATCH', data: { name: `${SECRET} Studio`, phone: '9999999999', upi_id: 'alpha@upi' } }), 'A settings');
  await ok(await call('/portfolio', { cookie: a, method: 'PUT', data: { title: `${SECRET} Portfolio`, about: `${SECRET} about` } }), 'A portfolio');
  const quote = await ok(await call('/quotations', { cookie: a, method: 'POST', data: { title: `${SECRET} Quote`, client: `${SECRET} Quote client`, items: [{ name: `${SECRET} Package`, rate: 75000, qty: 1 }] } }), 'A quotation');
  await ok(await call(`/quotations/${quote.id}/share`, { cookie: a, method: 'POST', data: { enabled: true } }), 'A quotation share');
  const form = new FormData();
  for (const [key, file] of [['full', '../public/demo/wedding-joke.jpg'], ['thumb', '../public/demo/t/wedding-joke.jpg']]) form.append(key, new Blob([readFileSync(new URL(file, import.meta.url))], { type: 'image/jpeg' }), 'alpha.jpg');
  form.append('filename', `${SECRET}.jpg`);
  await ok(await call(`/weddings/${wid}/photos`, { cookie: a, method: 'POST', form }), 'A photo');
  const aStudio = db.prepare("SELECT studio_id FROM users WHERE email = 'alpha@example.test'").get().studio_id;
  assert.ok(db.prepare('SELECT COUNT(*) n FROM photos').get().n >= 1, 'A photo stored');
  for (const role of ['client', 'guest']) await ok(await call(`/weddings/${wid}/keys`, { cookie: a, method: 'POST', data: { role } }), `A ${role} key`);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM access_links WHERE wedding_id = ?').get(wid).n >= 2, 'A share keys exist');

  // ---- Studio B: brand-new sign-up ----
  const b = await signup('Bravo');
  const bStudio = db.prepare("SELECT studio_id FROM users WHERE email = 'bravo@example.test'").get().studio_id;
  assert.notEqual(bStudio, aStudio, 'B has its own studio');
  for (const [t, col] of [['weddings', 'studio_id'], ['crew', 'studio_id'], ['calendar_items', 'studio_id'], ['quotations', 'studio_id'], ['portfolios', 'studio_id'], ['quote_images', 'studio_id']]) {
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${col} = ?`).get(bStudio).n, 0, `B starts with no ${t}`);
  }
  const bRow = db.prepare('SELECT * FROM studios WHERE id = ?').get(bStudio);
  assert.equal(bRow.name, 'Bravo Studio'); assert.equal(bRow.upi_id, ''); assert.equal(bRow.uploads_used ?? 0, 0);

  // B's own screens: nothing of A's appears, and they show an empty studio.
  const pages = ['/me', '/overview', '/photos', '/storage', '/quotations', '/portfolio', '/calendar', '/weddings', '/crew', '/studio'];
  for (const path of pages) {
    const r = await call(path, { cookie: b });
    const text = await r.text();
    assert.ok(!text.includes(SECRET) && !text.includes('alpha@'), `B ${path} shows A data: ${text.slice(0, 300)}`);
  }
  const overview = await ok(await call('/overview', { cookie: b }), 'B overview');
  const storage = await ok(await call('/storage', { cookie: b }), 'B storage');
  assert.equal((overview.weddings || []).length, 0, 'B overview lists no projects');
  assert.equal(storage.used_bytes ?? storage.bytes ?? 0, 0, 'B storage starts at zero');
  const bPhotos = await ok(await call('/photos', { cookie: b }), 'B photos');
  assert.equal((Array.isArray(bPhotos) ? bPhotos : bPhotos.photos || []).length, 0, 'B has no photos');
  assert.deepEqual(await ok(await call('/quotations', { cookie: b }), 'B quotes'), []);
  assert.equal((await ok(await call('/portfolio', { cookie: b }), 'B portfolio')).document, null);

  // ---- B attacks every numbered route with every id that exists, with every method ----
  const sources = ['index.js', 'videos.js', 'packages.js', 'imports.js'].map((f) => readFileSync(new URL('../worker/' + f, import.meta.url), 'utf8')).join('\n');
  const templates = [...new Set([...sources.matchAll(/\/\^((?:\\\/[^/\s]*?)+)\$\//g)].map((m) => m[1]).filter((s) => s.includes('(\\d+)')))]
    .map((s) => s.replace(/\\\//g, '/').replace(/\(\?:\/([a-z-]+)\)\?/g, '/$1').replace(/\((\/[a-z-]+)\)\?/g, '$1').replace(/\(\?:([^)]*)\)\?/g, '').replace(/\?$/, ''));
  // Optional-suffix routes the simple expansion above cannot spell out.
  const expanded = ['/quotations/(\\d+)', '/weddings/(\\d+)/package', '/weddings/(\\d+)/package/request', '/weddings/(\\d+)/package/confirm', '/videos/(\\d+)/full'];
  for (const t of templates) {
    const alt = t.match(/\(([a-z|-]+)\)/);
    if (alt) for (const word of alt[1].split('|')) expanded.push(t.replace(alt[0], word)); else expanded.push(t);
  }
  const maxId = Math.max(...tables().map((t) => db.prepare(`SELECT MAX(rowid) m FROM "${t}"`).get().m || 0), 5);
  const before = snapshot();
  let tried = 0; const leaks = [];
  for (const t of expanded) for (let n = 1; n <= maxId; n++) {
    const path = t.replaceAll('(\\d+)', String(n));
    if (/[()\\[\]]/.test(path)) continue;
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await call(path, { cookie: b, method, ...(method === 'GET' ? {} : { data: { name: 'BRAVO-WRITE', title: 'BRAVO-WRITE', couple: 'BRAVO-WRITE', picked: true, paid: true, enabled: true } }) });
      tried++;
      const type = r.headers.get('content-type') || '';
      const body = type.includes('json') || type.includes('text') ? await r.text() : `[${r.status} ${type} ${(await r.arrayBuffer()).byteLength} bytes]`;
      if (r.status < 300 && (body.includes(SECRET) || type.startsWith('image/') || type.startsWith('video/'))) leaks.push(`${method} ${path} -> ${r.status} ${body.slice(0, 160)}`);
    }
  }
  const after = snapshot();
  const changed = [];
  for (const t of Object.keys(before)) {
    const was = new Set(before[t]), now = new Set(after[t] || []);
    for (const row of before[t]) if (!now.has(row) && t !== 'sessions') changed.push(`${t} changed/removed: ${row.slice(0, 200)}`);
    for (const row of after[t] || []) if (!was.has(row) && t !== 'sessions') {
      const r = JSON.parse(row);
      const own = r.studio_id === bStudio || r.user_id === db.prepare("SELECT id FROM users WHERE email = 'bravo@example.test'").get().id;
      if (!own) changed.push(`${t} added outside B: ${row.slice(0, 200)}`);
    }
  }
  console.log(`isolation: ${expanded.length} route patterns x ids 1..${maxId} x 5 methods = ${tried} requests from B`);
  assert.deepEqual(leaks, [], 'B received A data');
  assert.deepEqual(changed, [], 'B changed data outside its own studio');
  console.log(expanded.join("\n"));
  // Control: the same detector does see A's own data when A asks, so a pass above is meaningful.
  const own = await call(`/weddings/${wid}`, { cookie: a }); assert.ok((await own.text()).includes(SECRET), "control: A sees own project");
  const pic = await call("/photos/1/full", { cookie: a }); assert.ok(pic.status === 200 && (pic.headers.get("content-type") || "").startsWith("image/"), "control: A sees own photo");
  assert.ok(expanded.length >= 20, `route coverage: ${expanded.join(" ")}`);
});
