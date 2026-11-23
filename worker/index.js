// Server code for piksnic (Cloudflare Worker + D1).
import { createHash } from 'node:crypto';
// Photographers and couples have accounts; guests use a wedding code plus a private guest token.

const SESSION_DAYS = 30;
const MATCH_THRESHOLD = 0.45; // face distance; lower is stricter (same person ~0.1–0.4, lookalikes ~0.5)
const MAX_FULL_BYTES = 1_900_000;
const FREE_STORAGE_GB = 2; // storage meter for free studios (paid plans raise studios.storage_gb)
// ---------- plans ----------
// Shown on the pricing section from src/app/plans.js (keep the numbers the same). Prices in rupees, excluding GST.
// stored = photos kept at once (deleting frees room). uploads = photos uploaded per billing period, replacements
// included (deleting never gives uploads back; resets when a paid period renews). Free: both for life, never reset.
// Limits are for the whole account. Enterprise uses its own studios.stored_limit / upload_limit.
const PLANS = {
  free: { stored: 1000, uploads: 1000 },
  starter: { monthly: { price: 499, stored: 15000, uploads: 30000 }, yearly: { price: 3299, stored: 20000, uploads: 40000 } },
  pro: { monthly: { price: 799, stored: 30000, uploads: 60000 }, yearly: { price: 4699, stored: 50000, uploads: 100000 } },
  studio: { monthly: { price: 1599, stored: 60000, uploads: 120000 }, yearly: { price: 6999, stored: 100000, uploads: 200000 } },
  enterprise: { custom: true },
};
const today = () => new Date().toISOString().slice(0, 10);
const nextDay = (d) => new Date(new Date(d + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);
// A paid plan counts until the end of its period (also after cancelling); afterwards Free rules apply. Photos stay.
const paidActive = (s) => s.plan !== 'free' && s.plan in PLANS && !!s.period_end && s.period_end >= today();
function entitlement(s) {
  if (!paidActive(s)) return { plan: 'free', billing: '', stored: PLANS.free.stored, uploads: PLANS.free.uploads, uploadsUsed: s.uploads_used, lifetime: true, lapsed: s.plan !== 'free' };
  const p = PLANS[s.plan], b = s.billing === 'yearly' ? 'yearly' : 'monthly';
  const lim = p.custom ? { stored: s.stored_limit, uploads: s.upload_limit } : p[b];
  return { plan: s.plan, billing: b, stored: lim.stored, uploads: lim.uploads, uploadsUsed: s.period_uploads, lifetime: false, status: s.plan_status, period_end: s.period_end };
}
// Photos the account keeps (the demo's sample photos don't count).
const STORED_SQL = "(SELECT COUNT(*) FROM photos p JOIN weddings x ON x.id = p.wedding_id WHERE x.studio_id = ? AND p.blob_key NOT LIKE 'demo:%')";
const uploadsOf = async (env, studioId) => {
  const s = await env.DB.prepare(`SELECT s.*, ${STORED_SQL} AS stored_now FROM studios s WHERE s.id = ?`).bind(studioId, studioId).first();
  const e = entitlement(s);
  return { ...e, storedNow: s.stored_now, storedLeft: Math.max(0, e.stored - s.stored_now), uploadsLeft: Math.max(0, e.uploads - e.uploadsUsed), storage_gb: s.storage_gb };
};
// What the dashboard shows (also used by the upload box).
const usageJson = (u) => ({ plan: u.plan, billing: u.billing, lifetime: u.lifetime, lapsed: !!u.lapsed, status: u.status || '', period_end: u.period_end || '',
  stored: u.storedNow, stored_limit: u.stored, uploads_used: u.uploadsUsed, upload_limit: u.uploads });

// Plan changes. Called by the payment step once a payment is confirmed (and by support). Rules:
// - start / change (new plan or billing cycle): the new limits apply at once and a new period starts today. Uploads used
//   in the current paid period are carried over, so changing plan never creates extra upload credits.
// - renew (same plan, next period paid): uploads used reset to 0; stored photos keep counting.
// - cancel: the plan runs to the end of its paid period, then Free rules apply. Nothing is deleted, ever.
const addPeriod = (from, billing) => {
  const d = new Date(from + 'T00:00:00Z'), day = d.getUTCDate();
  d.setUTCDate(1);
  if (billing === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1); else d.setUTCMonth(d.getUTCMonth() + 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last) - 1);
  return d.toISOString().slice(0, 10);
};
async function applyPlan(env, studioId, kind, { plan, billing = 'monthly', amount = 0, ref = '', storedLimit, uploadLimit } = {}) {
  const s = await env.DB.prepare('SELECT * FROM studios WHERE id = ?').bind(studioId).first();
  need(s, 404, 'Studio not found');
  need(['start', 'change', 'renew', 'cancel'].includes(kind), 400, 'Unknown plan event');
  if (ref && await env.DB.prepare('SELECT 1 FROM plan_events WHERE studio_id = ? AND ref = ?').bind(studioId, ref).first()) return;
  const db = env.DB, ev = (p, b) => db.prepare('INSERT INTO plan_events (studio_id, kind, plan, billing, amount, ref) VALUES (?, ?, ?, ?, ?, ?)').bind(studioId, kind, p, b, amount, ref);
  if (kind === 'cancel') return db.batch([db.prepare("UPDATE studios SET plan_status = 'cancelled' WHERE id = ?").bind(studioId), ev(s.plan, s.billing)]);
  if (kind === 'renew') {
    need(s.plan !== 'free', 400, 'Nothing to renew');
    // No early credit reset. A future payment integration must queue prepaid renewals until the period ends.
    need(!s.period_end || s.period_end < today(), 400, 'The current billing period has not ended yet');
    const from = today();
    return db.batch([db.prepare("UPDATE studios SET plan_status = 'active', period_start = ?, period_end = ?, period_uploads = 0 WHERE id = ?").bind(from, addPeriod(from, s.billing), studioId), ev(s.plan, s.billing)]);
  }
  need(plan in PLANS && plan !== 'free', 400, 'Unknown plan');
  billing = billing === 'yearly' ? 'yearly' : 'monthly';
  const carry = paidActive(s) ? s.period_uploads : 0;
  const custom = plan === 'enterprise' ? [int(storedLimit) || s.stored_limit, int(uploadLimit) || s.upload_limit] : [s.stored_limit, s.upload_limit];
  return db.batch([
    db.prepare("UPDATE studios SET plan = ?, billing = ?, plan_status = 'active', period_start = ?, period_end = ?, period_uploads = ?, stored_limit = ?, upload_limit = ? WHERE id = ?")
      .bind(plan, billing, today(), addPeriod(today(), billing), carry, custom[0], custom[1], studioId),
    ev(plan, billing),
  ]);
}

// ---------- helpers ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
const fail = (status, error) => json({ error }, status);
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (cond, status, msg) => { if (!cond) throw new HttpError(status, msg); };

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const randomCode = (len = 6) => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(len));
  return [...b].map((x) => chars[x % chars.length]).join('');
};

async function hashPassword(password, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function cookie(req, name) {
  const c = req.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}
function sessionCookie(token, maxAge) {
  return `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function body(req) {
  try { return await req.json(); } catch { throw new HttpError(400, 'Invalid request'); }
}
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const int = (v) => { const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? n : 0; };
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function toBytes(v) {
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return Uint8Array.from(v || []);
}
function b64ToDescriptor(b64) {
  const bin = atob(String(b64 || ''));
  need(bin.length === 512, 400, 'Invalid face data');
  const u = new Uint8Array(512);
  for (let i = 0; i < 512; i++) u[i] = bin.charCodeAt(i);
  return u;
}
// ---------- cloud photo storage (any S3-compatible bucket: Cloudflare R2, Amazon S3, Backblaze B2 …) ----------
// Set on the site's Environment: S3_ENDPOINT (e.g. https://<account>.r2.cloudflarestorage.com), S3_BUCKET,
// S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and optionally S3_REGION (default "auto"). The bucket stays private:
// every photo goes through servePhoto, which checks access first. Without these, photos stay in the database.
const s3On = (env) => !!(env.S3_ENDPOINT && env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}
const sha256Hex = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
// One signed request (AWS Signature V4) to the bucket.
async function s3(env, method, key, { body, query = '', headers = {} } = {}) {
  const region = env.S3_REGION || 'auto', base = new URL(env.S3_ENDPOINT);
  const path = `${base.pathname.replace(/\/$/, '')}/${env.S3_BUCKET}${key ? '/' + key.split('/').map(encodeURIComponent).join('/') : ''}`;
  const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8);
  const payload = await sha256Hex(body || '');
  const h = { host: base.host, 'x-amz-content-sha256': payload, 'x-amz-date': amz };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
  const names = Object.keys(h).sort();
  const canonical = [method, path, query, names.map((n) => `${n}:${String(h[n]).trim()}\n`).join(''), names.join(';'), payload].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  let k = await hmac('AWS4' + env.S3_SECRET_ACCESS_KEY, day);
  for (const part of [region, 's3', 'aws4_request']) k = await hmac(k, part);
  const sig = hex(await hmac(k, ['AWS4-HMAC-SHA256', amz, scope, await sha256Hex(canonical)].join('\n')));
  h.authorization = `AWS4-HMAC-SHA256 Credential=${env.S3_ACCESS_KEY_ID}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
  delete h.host;
  return fetch(`${base.origin}${path}${query ? '?' + query : ''}`, { method, headers: h, body });
}
async function s3Put(env, key, data) {
  const r = await s3(env, 'PUT', key, { body: data, headers: { 'content-type': 'image/jpeg' } });
  if (!r.ok) { console.error('storage put', r.status, (await r.text()).slice(0, 300)); throw new HttpError(502, 'The photo could not be saved to storage. Please try again.'); }
}
async function s3Delete(env, keys) {
  for (let i = 0; i < keys.length; i += 1000) {
    const body = enc.encode(`<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${keys.slice(i, i + 1000).map((k) => `<Object><Key>${k}</Key></Object>`).join('')}</Delete>`);
    const r = await s3(env, 'POST', '', { body, query: 'delete=', headers: { 'content-md5': createHash('md5').update(body).digest('base64'), 'content-type': 'application/xml' } });
    if (!r.ok) { console.error('storage delete', r.status, (await r.text()).slice(0, 300)); throw new HttpError(502, 'The photos could not be removed from storage. Please try again.'); }
  }
}
const blobKeys = (rows) => rows.filter((r) => r.blob_key && !r.blob_key.startsWith('demo:')).flatMap((r) => [`${r.blob_key}-full.jpg`, `${r.blob_key}-thumb.jpg`]);
// Removes these photos' files from the bucket (before their rows are deleted).
async function dropFiles(env, rows) {
  const keys = blobKeys(rows);
  if (!keys.length) return;
  need(s3On(env), 503, 'Photo storage is not connected right now. Please try again later.');
  await s3Delete(env, keys);
}
// A photo's file (full or thumb), from the bucket or, for older photos, from the database. Null when missing.
async function photoFile(env, id, kind) {
  const p = await env.DB.prepare('SELECT blob_key FROM photos WHERE id = ?').bind(id).first();
  // The demo's sample photos are the site's own files (public/demo), shared by every demo account.
  if (p?.blob_key?.startsWith('demo:')) {
    const r = await env.ASSETS.fetch(new URL(`/demo/${kind === 'thumb' ? 't/' : ''}${p.blob_key.slice(5)}.jpg`, 'https://assets.local'));
    return r.ok ? r.body : null;
  }
  if (p?.blob_key) {
    if (!s3On(env)) return null;
    const r = await s3(env, 'GET', `${p.blob_key}-${kind}.jpg`);
    return r.ok ? r.body : null;
  }
  const b = await env.DB.prepare('SELECT data FROM photo_blobs WHERE photo_id = ? AND kind = ?').bind(id, kind).first();
  return b ? toBytes(b.data) : null;
}
// Moves an older photo from the database into the bucket (done in the background the first time it is viewed).
async function moveToCloud(env, id, studioId, weddingId) {
  const { results } = await env.DB.prepare('SELECT kind, data FROM photo_blobs WHERE photo_id = ?').bind(id).all();
  const full = results.find((b) => b.kind === 'full'), thumb = results.find((b) => b.kind === 'thumb');
  if (!full || !thumb) return;
  const key = `photos/${studioId}/${weddingId}/${randomHex(12)}`;
  const f = toBytes(full.data), t = toBytes(thumb.data);
  await Promise.all([s3Put(env, `${key}-full.jpg`, f), s3Put(env, `${key}-thumb.jpg`, t)]);
  const r = await env.DB.prepare("UPDATE photos SET blob_key = ?, full_bytes = ?, thumb_bytes = ? WHERE id = ? AND blob_key = ''").bind(key, f.byteLength, t.byteLength, id).run();
  if (!r.meta.changes) return s3Delete(env, [`${key}-full.jpg`, `${key}-thumb.jpg`]);
  await env.DB.prepare('DELETE FROM photo_blobs WHERE photo_id = ?').bind(id).run();
}
// Empties the database of photo files, a few at a time in the background of API requests: real photos move to the
// bucket, the demo's sample photos point at the site's own copies. Older demo samples are left to swapWeddingPhotos.
let lastSweep = 0;
async function sweepPhotos(env) {
  if (Date.now() - lastSweep < 20000) return;
  lastSweep = Date.now();
  const cloud = s3On(env);
  const samples = [...DEMO_NAMES].map((n) => `'${n}.jpg'`).join(',');
  const { results } = await env.DB.prepare(
    `SELECT * FROM (SELECT p.id, p.filename, w.studio_id, w.id AS wedding_id,
       EXISTS(SELECT 1 FROM users u WHERE u.studio_id = w.studio_id AND u.email LIKE '%@demo.local') AS demo
     FROM photos p JOIN weddings w ON w.id = p.wedding_id
     WHERE p.blob_key = '' AND EXISTS (SELECT 1 FROM photo_blobs b WHERE b.photo_id = p.id))
     WHERE (demo AND filename IN (${samples})) OR (? AND NOT (demo AND filename IN (${samples}, ${OLD_WEDDING})))
     ORDER BY id DESC LIMIT 12`
  ).bind(cloud ? 1 : 0).all();
  for (const p of results) {
    const name = p.filename.replace(/\.jpg$/, '');
    if (p.demo && DEMO_NAMES.has(name)) {
      const size = (k) => `COALESCE((SELECT LENGTH(data) FROM photo_blobs WHERE photo_id = ${p.id} AND kind = '${k}'), 0)`;
      await env.DB.batch([
        env.DB.prepare(`UPDATE photos SET blob_key = ?, full_bytes = ${size('full')}, thumb_bytes = ${size('thumb')} WHERE id = ? AND blob_key = ''`).bind(`demo:${name}`, p.id),
        env.DB.prepare("DELETE FROM photo_blobs WHERE photo_id = ? AND EXISTS (SELECT 1 FROM photos WHERE id = ? AND blob_key != '')").bind(p.id, p.id),
      ]);
    } else if (cloud) {
      await moveToCloud(env, p.id, p.studio_id, p.wedding_id).catch((e) => console.error('move to cloud', p.id, e));
    }
  }
}

function asFloats(blob) {
  const b = toBytes(blob);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
function distance(a, b) {
  let s = 0;
  for (let i = 0; i < 128; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

// ---------- auth ----------
async function currentUser(req, env) {
  const token = cookie(req, 'sid');
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.phone, u.role, u.studio_id FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
  ).bind(await sha256(token)).first();
  return row || null;
}
async function startSession(env, userId) {
  const token = randomHex(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString().replace('T', ' ').slice(0, 19);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), userId, expires).run();
  return sessionCookie(token, SESSION_DAYS * 86400);
}

async function signup(req, env) {
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : 'photographer';
  const name = str(b.name, 80), studio = str(b.studio, 80), email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 20);
  const password = String(b.password || '');
  need(name, 400, 'Please enter your name');
  if (role === 'photographer') need(studio, 400, 'Please enter your studio name');
  else need(str(b.event_name, 100), 400, 'Please give your event a name');
  if (b.event_date) need(/^\d{4}-\d{2}-\d{2}$/.test(String(b.event_date)), 400, 'Please pick a valid date');
  need(isEmail(email), 400, 'Please enter a valid email');
  need(password.length >= 8, 400, 'Password must be at least 8 characters');
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  need(!exists, 409, 'An account with this email already exists. Please log in.');
  const { hash, salt } = await hashPassword(password);
  let u;
  if (role === 'photographer') {
    const s = await env.DB.prepare(`INSERT INTO studios (name, phone, city, website, storage_gb) VALUES (?, ?, ?, ?, ${FREE_STORAGE_GB}) RETURNING id`)
      .bind(studio, phone, str(b.city, 60), str(b.website, 120)).first();
    u = await env.DB.prepare(
      "INSERT INTO users (email, name, phone, role, studio_id, password_hash, salt) VALUES (?, ?, ?, 'photographer', ?, ?, ?) RETURNING id"
    ).bind(email, name, phone, s.id, hash, salt).first();
  } else {
    u = await env.DB.prepare(
      "INSERT INTO users (email, name, phone, role, password_hash, salt) VALUES (?, ?, ?, 'client', ?, ?) RETURNING id"
    ).bind(email, name, phone, hash, salt).first();
    await env.DB.prepare('INSERT INTO client_profiles (user_id, event_name, event_kind, event_date, city, photographer) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(u.id, str(b.event_name, 100), str(b.event_kind, 40), str(b.event_date, 10), str(b.city, 60), str(b.photographer, 80)).run();
  }
  return json({ ok: true, role }, 201, { 'set-cookie': await startSession(env, u.id) });
}

async function login(req, env) {
  const b = await body(req);
  const email = str(b.email, 120).toLowerCase();
  const u = await env.DB.prepare('SELECT id, role, password_hash, salt FROM users WHERE email = ?').bind(email).first();
  const { hash } = await hashPassword(String(b.password || ''), u ? u.salt : '00'.repeat(16));
  need(u && safeEqual(hash, u.password_hash), 401, 'Email or password is incorrect');
  return json({ ok: true, role: u.role }, 200, { 'set-cookie': await startSession(env, u.id) });
}

// A fresh photographer account filled with sample weddings, so anyone can try the app in one click.
// Sample photos for the demo projects (files in public/demo, thumbnails in public/demo/t): [name, width, height].
const DEMO_PHOTOS = {
  'Sports event': [['marathon-1', 1600, 1067], ['marathon-5', 1067, 1600], ['marathon-2', 1600, 1067], ['marathon-3', 1600, 1067], ['marathon-4', 1600, 1067], ['marathon-6', 1600, 1067], ['marathon-7', 1600, 1067]],
  Wedding: [['wedding-kiss', 1195, 1600], ['wedding-reception', 1600, 893], ['wedding-joke', 1600, 893], ['wedding-bride-tree', 1195, 1600], ['wedding-henna', 1600, 893], ['wedding-walk', 1600, 893], ['wedding-bride-forest', 1195, 1600], ['wedding-guests', 1600, 893], ['wedding-path', 1600, 893]],
};
const DEMO_NAMES = new Set(Object.values(DEMO_PHOTOS).flat().map(([n]) => n));

async function demo(req, env, user) {
  const db = env.DB;
  // Same browser, same demo account: anything uploaded there is still there next time.
  if (isDemo(user)) { await repairDemo(req, env, user); return json({ ok: true, role: 'photographer' }); }
  const s = await db.prepare(`INSERT INTO studios (name, phone, upi_id, storage_gb) VALUES ('Demo Studio', '9800000000', 'demostudio@upi', ${FREE_STORAGE_GB}) RETURNING id`).first();
  const { hash, salt } = await hashPassword(randomHex(16));
  const u = await db.prepare(
    "INSERT INTO users (email, name, phone, role, studio_id, password_hash, salt) VALUES (?, 'Vivek', '', 'photographer', ?, ?, ?) RETURNING id"
  ).bind(`demo-${randomHex(6)}@demo.local`, s.id, hash, salt).first();
  const crewNames = [['Arjun Kapoor', 'Photographer'], ['Neha Mehta', 'Cinematographer'], ['Rahul Singh', 'Photographer'], ['Pooja Shah', 'Editor']];
  const crew = [];
  for (const [n, r] of crewNames) crew.push((await db.prepare('INSERT INTO crew (studio_id, name, role) VALUES (?, ?, ?) RETURNING id').bind(s.id, n, r).first()).id);
  await seedDemo(req, env, s.id, crew);
  return json({ ok: true, role: 'photographer' }, 201, { 'set-cookie': await startSession(env, u.id) });
}

const isDemo = (user) => user?.role === 'photographer' && !!user.email?.endsWith('@demo.local');

// Demo accounts made before the sample photos (empty projects) are brought up to date the next time they are opened.
async function repairDemo(req, env, user) {
  const db = env.DB;
  const has = await db.prepare("SELECT 1 FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? AND p.filename IN ('marathon-1.jpg', 'wedding-couple.jpg', 'wedding-kiss.jpg', 'summit-1.jpg') LIMIT 1").bind(user.studio_id).first();
  if (has) {
    await swapWeddingPhotos(req, env, user.studio_id);
    await backfillDemoFaces(req, env, user.studio_id);
    // The summit demo project was taken out of the demo: remove it from existing demo accounts too.
    const { results: old } = await db.prepare("SELECT id FROM weddings WHERE studio_id = ? AND couple = 'TechNext Summit'").bind(user.studio_id).all();
    for (const w of old) await deleteWedding(env, user, w.id);
    return;
  }
  const own = await db.prepare('SELECT 1 FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? LIMIT 1').bind(user.studio_id).first();
  if (own) return; // photos uploaded by the person: leave the account as it is
  const { results: ws } = await db.prepare('SELECT id FROM weddings WHERE studio_id = ?').bind(user.studio_id).all();
  for (const w of ws) await deleteWedding(env, user, w.id);
  const { results: cr } = await db.prepare('SELECT id FROM crew WHERE studio_id = ? ORDER BY id LIMIT 4').bind(user.studio_id).all();
  const crew = cr.map((c) => c.id);
  while (crew.length < 4) crew.push((await db.prepare("INSERT INTO crew (studio_id, name, role) VALUES (?, 'Arjun Kapoor', 'Photographer') RETURNING id").bind(user.studio_id).first()).id);
  await seedDemo(req, env, user.studio_id, crew);
}

// Demo accounts made with the earlier wedding sample photos get the current ones instead.
const OLD_WEDDING = ['wedding-couple', 'wedding-pheras', 'wedding-haldi-joy', 'wedding-bride-veil', 'wedding-decor', 'wedding-haldi-family', 'wedding-mehndi-hand', 'wedding-bride-portrait'].map((n) => `'${n}.jpg'`).join(',');
async function swapWeddingPhotos(req, env, studioId) {
  const db = env.DB;
  const { results: ws } = await db.prepare(`SELECT DISTINCT p.wedding_id AS id FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? AND p.filename IN (${OLD_WEDDING})`).bind(studioId).all();
  for (const { id } of ws) {
    const old = `SELECT id FROM photos WHERE wedding_id = ? AND filename IN (${OLD_WEDDING})`;
    await db.batch([
      db.prepare(`DELETE FROM photo_blobs WHERE photo_id IN (${old})`).bind(id),
      db.prepare(`DELETE FROM faces WHERE photo_id IN (${old})`).bind(id),
      db.prepare(`DELETE FROM picks WHERE photo_id IN (${old})`).bind(id),
      db.prepare(`DELETE FROM photos WHERE id IN (${old})`).bind(id),
    ]);
    const cover = await addDemoPhotos(req, env, id, 'Wedding');
    if (cover) await db.prepare(`UPDATE weddings SET cover_photo_id = ? WHERE id = ? AND (cover_photo_id IS NULL OR cover_photo_id NOT IN (SELECT id FROM photos WHERE wedding_id = ?))`).bind(cover, id, id).run();
  }
}

// Face codes of the demo photos (public/demo/faces.json, made with the same face model as uploads).
async function demoFaces(req, env) {
  const r = await env.ASSETS.fetch(new URL('/demo/faces.json', req.url));
  return r.ok ? r.json() : {};
}
const faceStmts = (db, photoId, weddingId, codes) => (codes || []).map((c) => db.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (?, ?, ?)').bind(photoId, weddingId, b64ToDescriptor(c).buffer));

// Demo photos stored before face codes existed get them, so selfie search works in every demo account.
async function backfillDemoFaces(req, env, studioId) {
  const db = env.DB;
  const { results } = await db.prepare("SELECT p.id, p.wedding_id, p.filename FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? AND p.face_count = 0 AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.photo_id = p.id) AND (p.filename LIKE 'marathon-%' OR p.filename LIKE 'wedding-%')").bind(studioId).all();
  if (!results.length) return;
  const faces = await demoFaces(req, env);
  for (const p of results) {
    const codes = faces[p.filename.replace(/\.jpg$/, '')];
    if (codes?.length) await db.batch([...faceStmts(db, p.id, p.wedding_id, codes), db.prepare('UPDATE photos SET face_count = ? WHERE id = ?').bind(codes.length, p.id)]);
  }
}

async function addDemoPhotos(req, env, weddingId, kind) {
  const db = env.DB;
  const faces = await demoFaces(req, env);
  let cover = null;
  for (const [name, wd, ht] of DEMO_PHOTOS[kind] || []) {
    const get = async (path) => { const r = await env.ASSETS.fetch(new URL(path, req.url)); return r.ok ? r.arrayBuffer() : null; };
    const full = await get(`/demo/${name}.jpg`), thumb = await get(`/demo/t/${name}.jpg`);
    if (!full || !thumb) continue;
    const codes = faces[name] || [];
    // No copy of the file: the photo points at the site's own sample (see photoFile).
    const p = await db.prepare('INSERT INTO photos (wedding_id, filename, width, height, face_count, blob_key, full_bytes, thumb_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(weddingId, `${name}.jpg`, wd, ht, codes.length, `demo:${name}`, full.byteLength, thumb.byteLength).first();
    if (codes.length) await db.batch(faceStmts(db, p.id, weddingId, codes));
    cover ??= p.id;
  }
  return cover;
}

async function seedDemo(req, env, studioId, crew) {
  const db = env.DB;
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  // A mix of shoots: a marathon and a wedding.
  const weddings = [
    { couple: 'City Half Marathon 2026', kind: 'Sports event', city: 'Mumbai', venue: 'Marine Drive', start: 24, end: 24, client: 'Run Mumbai Club', amount: 90000, status: 'booked',
      fns: [['Start line', 24, '05:30'], ['On the course', 24, '06:30'], ['Finish & medals', 24, '09:00']],
      pays: [['Advance', 30000, -4, true], ['After delivery', 60000, 30, false]],
      tasks: [[0, 'Plan camera spots along the route', -2]] },
    { couple: 'Ananya & Rohan', kind: 'Wedding', city: 'Udaipur', venue: 'Leela Palace', start: 6, end: 8, client: 'Ananya Sharma', amount: 350000, status: 'booked',
      fns: [['Haldi', 6, '10:00'], ['Sangeet', 6, '20:00'], ['Wedding', 7, '19:00'], ['Reception', 8, '20:00']],
      pays: [['Advance', 100000, -20, true], ['Before the wedding', 150000, 2, false], ['On album delivery', 100000, 40, false]],
      tasks: [[0, 'Recce the venue and plan shots', -2]] },
  ];
  for (const w of weddings) {
    const row = await db.prepare(
      `INSERT INTO weddings (studio_id, couple, kind, city, venue, start_date, end_date, client_name, package_amount, status, invite_token, guest_code, gallery_token)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(studioId, w.couple, w.kind, w.city, w.venue, day(w.start), day(w.end), w.client, w.amount, w.status, randomHex(16), randomCode(), randomHex(12)).first();
    const stmts = [];
    for (const [i, [n, d, t]] of w.fns.entries()) {
      const e = await db.prepare('INSERT INTO events (wedding_id, name, date, time, venue) VALUES (?, ?, ?, ?, ?) RETURNING id').bind(row.id, n, day(d), t, w.venue).first();
      stmts.push(db.prepare('INSERT INTO event_crew (event_id, crew_id) VALUES (?, ?)').bind(e.id, crew[i % 3]));
      stmts.push(db.prepare('INSERT INTO event_crew (event_id, crew_id) VALUES (?, ?)').bind(e.id, crew[(i + 1) % 3]));
    }
    for (const [l, a, d, paid] of w.pays) {
      stmts.push(db.prepare(`INSERT INTO payments (wedding_id, label, amount, due_date, paid_at) VALUES (?, ?, ?, ?, ${paid ? "datetime('now')" : 'NULL'})`).bind(row.id, l, a, day(d)));
    }
    for (const [c, title, d] of w.tasks) {
      stmts.push(db.prepare('INSERT INTO tasks (wedding_id, crew_id, title, due_date) VALUES (?, ?, ?, ?)').bind(row.id, crew[c], title, day(w.status === 'shot' ? d : w.start + d)));
    }
    await db.batch(stmts);
    const cover = await addDemoPhotos(req, env, row.id, w.kind);
    if (cover) await db.prepare('UPDATE weddings SET cover_photo_id = ? WHERE id = ?').bind(cover, row.id).run();
  }
}

async function logout(req, env) {
  const token = cookie(req, 'sid');
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
}

async function me(user, env) {
  if (!user) return json({ user: null });
  const studio = user.studio_id ? await env.DB.prepare('SELECT id, name, phone, upi_id, email, city, address, website, gstin, guest_search, guest_download, invite_message, storage_gb, watermark_v FROM studios WHERE id = ?').bind(user.studio_id).first() : null;
  return json({ user, studio });
}

async function readInvite(env, token) {
  const w = await env.DB.prepare(
    `SELECT w.id, w.couple, w.start_date, w.end_date, w.city, w.client_name, w.client_email, w.client_user_id, s.name AS studio
     FROM weddings w JOIN studios s ON s.id = w.studio_id WHERE w.invite_token = ?`
  ).bind(token).first();
  need(w, 404, 'This invite link is not valid');
  return w;
}
async function acceptInvite(req, env, token) {
  const w = await readInvite(env, token);
  need(!w.client_user_id, 409, 'This invite has already been used. Please log in.');
  const b = await body(req);
  const name = str(b.name, 80), email = str(b.email, 120).toLowerCase(), password = String(b.password || '');
  need(name, 400, 'Please enter your name');
  need(isEmail(email), 400, 'Please enter a valid email');
  need(password.length >= 8, 400, 'Password must be at least 8 characters');
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  need(!exists, 409, 'An account with this email already exists. Please log in.');
  const { hash, salt } = await hashPassword(password);
  const u = await env.DB.prepare(
    "INSERT INTO users (email, name, phone, role, password_hash, salt) VALUES (?, ?, ?, 'client', ?, ?) RETURNING id"
  ).bind(email, name, str(b.phone, 20), hash, salt).first();
  await env.DB.prepare('UPDATE weddings SET client_user_id = ?, client_email = ? WHERE id = ?').bind(u.id, email, w.id).run();
  await ensureLinks(env, 'w.id = ?', w.id);
  const cl = await env.DB.prepare("SELECT id FROM access_links WHERE wedding_id = ? AND role = 'client' ORDER BY revoked_at IS NOT NULL, id LIMIT 1").bind(w.id).first();
  await env.DB.prepare('INSERT OR IGNORE INTO access_grants (link_id, wedding_id, user_id) VALUES (?, ?, ?)').bind(cl.id, w.id, u.id).run();
  return json({ ok: true, role: 'client' }, 201, { 'set-cookie': await startSession(env, u.id) });
}

// ---------- access ----------
// Private sharing: a shared gallery link opens "Who are you?". A client/host enters name, email and the project's
// host key; a guest enters name and the guest key. Host keys only work as host keys and guest keys only as guest keys.
// Each entry is a visitor (cookie `axs`). Every gallery, guest page and photo checks live access: the visitor (or a
// logged-in account's grant) is not removed, and its key is not turned off, expired or replaced.
const ACCESS_DAYS = 30;
async function currentVisitor(req, env) {
  const toks = (cookie(req, 'axs') || '').split('.').filter((t) => /^[a-f0-9]{48}$/.test(t)).slice(-8);
  if (!toks.length) return null;
  const hashes = await Promise.all(toks.map(sha256));
  const { results } = await env.DB.prepare(
    `SELECT v.* FROM access_visitors v WHERE v.revoked_at IS NULL AND v.created_at > datetime('now', '-${ACCESS_DAYS} days') AND v.token_hash IN (${hashes.map(() => '?').join(',')})`
  ).bind(...hashes).all();
  return results.length ? { visitor: true, id: 0, list: results, name: results[results.length - 1].name, phone: '' } : null;
}
const visitorFor = (user, weddingId) => (user?.list || []).filter((v) => v.wedding_id === weddingId).pop() || null;
async function accessFor(env, user, w) {
  if (!user) return null;
  if (user.role === 'photographer' && user.studio_id === w.studio_id) return { owner: true, view: true, download: true, select: false, search: true, client: false, events: null };
  const live = "l.revoked_at IS NULL AND (l.expires_on = '' OR l.expires_on >= date('now'))";
  let results = [];
  // Keys entered on this device (visitors), plus a logged-in account's own grants.
  const ids = (user.list || []).filter((v) => v.wedding_id === w.id).map((v) => v.link_id);
  if (ids.length) results = (await env.DB.prepare(`SELECT l.* FROM access_links l WHERE l.wedding_id = ? AND ${live} AND l.id IN (${ids.map(() => '?').join(',')})`).bind(w.id, ...ids).all()).results;
  if (!user.visitor) {
    results = results.concat((await env.DB.prepare(
      `SELECT l.* FROM access_grants g JOIN access_links l ON l.id = g.link_id WHERE g.user_id = ? AND g.wedding_id = ? AND g.revoked_at IS NULL AND ${live}`
    ).bind(user.id, w.id).all()).results);
  }
  if (!results.length) return null;
  const a = { owner: false, view: false, download: false, select: false, search: false, client: false, events: new Set() };
  let all = false;
  for (const l of results) {
    a.view ||= !!l.can_view; a.download ||= !!l.can_download; a.select ||= !!l.can_select; a.search ||= !!l.can_search; a.client ||= l.role === 'client';
    if (l.can_view) { if (!l.event_ids) all = true; else l.event_ids.split(',').forEach((x) => a.events.add(+x)); }
  }
  if (all) a.events = null;
  return a;
}
const eventOk = (a, eventId) => !a.events || a.events.has(eventId);
// Every project has two secure keys: one for the client/host and a different one for guests.
const NEW_KEY = 'upper(hex(randomblob(6)))';
async function ensureLinks(env, where, ...binds) {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search)
      SELECT w.id, ${NEW_KEY}, 'client', 'Client / host', 1, 1, 1, 1 FROM weddings w WHERE ${where} AND NOT EXISTS (SELECT 1 FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'client')`).bind(...binds),
    env.DB.prepare(`INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search)
      SELECT w.id, ${NEW_KEY}, 'guest', 'Guests', 1, 1, 0, 1 FROM weddings w WHERE ${where} AND NOT EXISTS (SELECT 1 FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'guest')`).bind(...binds),
  ]);
}
const LINK_KEYS = "(SELECT key FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'client' AND l.revoked_at IS NULL ORDER BY l.id LIMIT 1) AS client_key, (SELECT key FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'guest' AND l.revoked_at IS NULL ORDER BY l.id LIMIT 1) AS guest_key";
const USED = '((SELECT COUNT(*) FROM access_grants g WHERE g.link_id = l.id) + (SELECT COUNT(*) FROM access_visitors v WHERE v.link_id = l.id))';
const cleanKey = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
const linkStatus = (l) => (l.revoked_at ? 'revoked' : l.expires_on && l.expires_on < new Date().toISOString().slice(0, 10) ? 'expired' : l.max_uses && l.used >= l.max_uses ? 'full' : 'ok');
const linkDest = (l) => (l.can_view && (l.gallery_on || !l.can_search) ? '/p/' + l.gallery_token : l.can_search ? '/g/' + l.guest_code : '/p/' + l.gallery_token);
const STATUS_MSG = { revoked: 'This key was turned off by the photographer.', expired: 'This key has expired.', full: 'This key has reached its limit of people.' };
// Entry with a key from "Who are you?": role decides which kind of key is accepted.
async function enterWithKey(req, env) {
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : b.role === 'guest' ? 'guest' : '';
  need(role, 400, 'Please choose who you are');
  const name = str(b.name, 80), email = str(b.email, 120).toLowerCase(), key = cleanKey(b.key);
  need(name, 400, 'Please enter your name');
  if (role === 'client') need(isEmail(email), 400, 'Please enter a valid email');
  const label = role === 'client' ? 'host access key' : 'guest access key';
  need(key, 400, `Please enter your ${label}`);
  const l = key.length >= 8 ? await env.DB.prepare(
    `SELECT l.*, w.gallery_token, w.guest_code, w.gallery_on, ${USED} AS used FROM access_links l JOIN weddings w ON w.id = l.wedding_id WHERE l.key = ? AND l.role = ?`
  ).bind(key, role).first() : null;
  need(l, 403, `That ${label} isn’t right. Please check it with your photographer.`);
  const st = linkStatus(l);
  need(st === 'ok', 403, STATUS_MSG[st] + ' Please ask your photographer for a new one.');
  const token = randomHex(24);
  await env.DB.prepare('INSERT INTO access_visitors (link_id, wedding_id, role, name, email, token_hash) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(l.id, l.wedding_id, role, name, role === 'client' ? email : '', await sha256(token)).run();
  // A logged-in client account that enters a host key also keeps the access in its account.
  const user = role === 'client' ? await currentUser(req, env) : null;
  if (user?.role === 'client') {
    await env.DB.prepare('INSERT OR IGNORE INTO access_grants (link_id, wedding_id, user_id) VALUES (?, ?, ?)').bind(l.id, l.wedding_id, user.id).run();
    if (!(await env.DB.prepare('SELECT 1 FROM weddings WHERE client_user_id = ?').bind(user.id).first()))
      await env.DB.prepare('UPDATE weddings SET client_user_id = ?, client_email = ? WHERE id = ? AND client_user_id IS NULL').bind(user.id, user.email, l.wedding_id).run();
  }
  const toks = (cookie(req, 'axs') || '').split('.').filter((t) => /^[a-f0-9]{48}$/.test(t)).slice(-7);
  return json({ ok: true, dest: linkDest(l) }, 201, { 'set-cookie': `axs=${[...toks, token].join('.')}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ACCESS_DAYS * 86400}` });
}
// Photographer: manage a project's access links and the people who joined.
const LINK_FLAGS = ['can_view', 'can_download', 'can_select', 'can_search'];
function linkFields(b, w) {
  const f = {};
  if ('label' in b) f.label = str(b.label, 60);
  for (const k of LINK_FLAGS) if (k in b) f[k] = b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' ? 1 : 0;
  if ('max_uses' in b) f.max_uses = Math.max(0, Math.min(100000, int(b.max_uses) || 0));
  if ('expires_on' in b) { const d = str(b.expires_on, 10); need(!d || /^\d{4}-\d{2}-\d{2}$/.test(d), 400, 'Please pick a valid expiry date'); f.expires_on = d; }
  if ('event_ids' in b) f.event_ids = (Array.isArray(b.event_ids) ? b.event_ids : String(b.event_ids || '').split(',')).map((x) => int(x)).filter(Boolean).join(',');
  return f;
}
async function listLinks(env, user, wid) {
  await ownWedding(env, user, wid);
  await ensureLinks(env, 'w.id = ?', wid);
  const { results: links } = await env.DB.prepare(`SELECT l.*, ${USED} AS used FROM access_links l WHERE l.wedding_id = ? ORDER BY l.revoked_at IS NOT NULL, l.id`).bind(wid).all();
  const { results: people } = await env.DB.prepare(
    `SELECT 'g' AS kind, g.id, g.link_id, g.revoked_at, g.created_at, u.name, u.email FROM access_grants g JOIN users u ON u.id = g.user_id WHERE g.wedding_id = ?
     UNION ALL SELECT 'v', v.id, v.link_id, v.revoked_at, v.created_at, v.name, v.email FROM access_visitors v WHERE v.wedding_id = ? ORDER BY 5 DESC`
  ).bind(wid, wid).all();
  return json({ links: links.map((l) => ({ ...l, status: linkStatus(l), people: people.filter((p) => p.link_id === l.id) })) });
}
async function createLink(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : 'guest';
  const f = { label: role === 'client' ? 'Client / host' : 'Guests', can_view: 1, can_download: 1, can_select: role === 'client' ? 1 : 0, can_search: 1, max_uses: 0, expires_on: '', event_ids: '', ...linkFields(b) };
  if (!f.label) f.label = role === 'client' ? 'Client / host' : 'Guests';
  const key = await freshKey(env);
  const l = await env.DB.prepare(
    'INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search, max_uses, expires_on, event_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, key'
  ).bind(wid, key, role, f.label, f.can_view, f.can_download, f.can_select, f.can_search, f.max_uses, f.expires_on, f.event_ids).first();
  return json(l, 201);
}
// "Generate Host Key" / "Generate Guest Key": a new secure key for this project and role, saved on the server.
// The previous key of that role stops working (everyone who used it must enter the new one). Sharing turns on.
async function generateKey(req, env, user, wid) {
  const w = await ownWedding(env, user, wid);
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : b.role === 'guest' ? 'guest' : '';
  need(role, 400, 'Choose host or guest');
  await ensureLinks(env, 'w.id = ?', wid);
  const l = await env.DB.prepare('SELECT id FROM access_links WHERE wedding_id = ? AND role = ? ORDER BY revoked_at IS NOT NULL, id LIMIT 1').bind(wid, role).first();
  const key = await freshKey(env);
  await env.DB.batch([
    env.DB.prepare("UPDATE access_links SET key = ?, revoked_at = NULL, expires_on = CASE WHEN expires_on != '' AND expires_on < date('now') THEN '' ELSE expires_on END WHERE id = ?").bind(key, l.id),
    env.DB.prepare("UPDATE access_visitors SET revoked_at = datetime('now') WHERE link_id = ? AND revoked_at IS NULL").bind(l.id),
    env.DB.prepare("UPDATE access_grants SET revoked_at = datetime('now') WHERE link_id = ? AND revoked_at IS NULL").bind(l.id),
    env.DB.prepare('UPDATE weddings SET gallery_on = 1 WHERE id = ?').bind(wid),
  ]);
  return json({ key, role, gallery_token: w.gallery_token }, 201);
}
async function freshKey(env) {
  let key = randomCode(12);
  for (let i = 0; i < 5 && (await env.DB.prepare('SELECT 1 FROM access_links WHERE key = ?').bind(key).first()); i++) key = randomCode(12);
  return key;
}
async function ownLink(env, user, id) {
  requirePhotographer(user);
  const l = await env.DB.prepare('SELECT l.* FROM access_links l JOIN weddings w ON w.id = l.wedding_id WHERE l.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(l, 404, 'Access link not found');
  return l;
}
async function updateLink(req, env, user, id) {
  await ownLink(env, user, id);
  const b = await body(req);
  const f = linkFields(b);
  if ('revoked' in b) f.revoked_at = b.revoked ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
  if (b.regenerate) {
    // New key: the old key stops working and everyone who entered with it must enter the new one.
    f.key = await freshKey(env);
    await env.DB.batch([
      env.DB.prepare("UPDATE access_visitors SET revoked_at = datetime('now') WHERE link_id = ? AND revoked_at IS NULL").bind(id),
      env.DB.prepare("UPDATE access_grants SET revoked_at = datetime('now') WHERE link_id = ? AND revoked_at IS NULL").bind(id),
    ]);
  }
  const keys = Object.keys(f);
  if (keys.length) await env.DB.prepare(`UPDATE access_links SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).bind(...keys.map((k) => f[k]), id).run();
  return json({ ok: true, key: f.key });
}
async function updateVisitor(req, env, user, id) {
  requirePhotographer(user);
  const v = await env.DB.prepare('SELECT v.id FROM access_visitors v JOIN weddings w ON w.id = v.wedding_id WHERE v.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(v, 404, 'Not found');
  const b = await body(req);
  await env.DB.prepare(`UPDATE access_visitors SET revoked_at = ${b.revoked ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}
async function updateGrant(req, env, user, id) {
  requirePhotographer(user);
  const g = await env.DB.prepare('SELECT g.id FROM access_grants g JOIN weddings w ON w.id = g.wedding_id WHERE g.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(g, 404, 'Not found');
  const b = await body(req);
  await env.DB.prepare(`UPDATE access_grants SET revoked_at = ${b.revoked ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

function requirePhotographer(user) { need(user, 401, 'Please log in'); need(user.role === 'photographer', 403, 'Only photographers can do this'); }
async function ownWedding(env, user, id) {
  requirePhotographer(user);
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first();
  need(w, 404, 'Wedding not found');
  return w;
}
async function clientWedding(env, user) {
  need(user, 401, 'Please log in');
  need(user.role === 'client', 403, 'Only the couple can do this');
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE client_user_id = ? ORDER BY id DESC LIMIT 1').bind(user.id).first();
  need(w, 404, 'No wedding is linked to your account yet');
  return w;
}
async function weddingForViewer(env, user, id) {
  need(user, 401, 'Please log in');
  if (user.role === 'photographer') return ownWedding(env, user, id);
  const w = await clientWedding(env, user);
  need(w.id === id, 404, 'Wedding not found');
  return w;
}
async function guestFor(env, user, w) {
  const v = visitorFor(user, w.id);
  if (v) return env.DB.prepare('SELECT * FROM guests WHERE wedding_id = ? AND visitor_id = ? ORDER BY id LIMIT 1').bind(w.id, v.id).first();
  if (user.visitor) return null;
  return env.DB.prepare('SELECT * FROM guests WHERE wedding_id = ? AND user_id = ? ORDER BY id LIMIT 1').bind(w.id, user.id).first();
}

// ---------- shared reads ----------
async function eventsWithCrew(env, weddingIds) {
  if (!weddingIds.length) return [];
  const q = weddingIds.map(() => '?').join(',');
  const { results: ev } = await env.DB.prepare(`SELECT * FROM events WHERE wedding_id IN (${q}) ORDER BY date, time`).bind(...weddingIds).all();
  if (!ev.length) return [];
  const eq = ev.map(() => '?').join(',');
  const { results: ec } = await env.DB.prepare(`SELECT event_id, crew_id FROM event_crew WHERE event_id IN (${eq})`).bind(...ev.map((e) => e.id)).all();
  return ev.map((e) => ({ ...e, crew: ec.filter((x) => x.event_id === e.id).map((x) => x.crew_id) }));
}
async function photoList(env, weddingId) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.event_id, p.width, p.height, p.face_count, p.filename,
            EXISTS(SELECT 1 FROM picks k WHERE k.wedding_id = p.wedding_id AND k.photo_id = p.id) AS picked
     FROM photos p WHERE p.wedding_id = ? ORDER BY p.id`
  ).bind(weddingId).all();
  return results;
}

// ---------- photographer ----------
async function overview(env, user) {
  requirePhotographer(user);
  const sid = user.studio_id;
  const studio = await env.DB.prepare('SELECT id, name, phone, upi_id, email, city, address, website, gstin, guest_search, guest_download, invite_message, storage_gb FROM studios WHERE id = ?').bind(sid).first();
  await ensureLinks(env, 'w.studio_id = ?', sid);
  const { results: weddings } = await env.DB.prepare(
    `SELECT w.*, ${LINK_KEYS},
      (SELECT COUNT(*) FROM photos p WHERE p.wedding_id = w.id) AS photo_count,
      (SELECT COUNT(*) FROM picks k WHERE k.wedding_id = w.id) AS pick_count,
      (SELECT COUNT(*) FROM guests g WHERE g.wedding_id = w.id) AS guest_count,
      (SELECT COUNT(*) FROM events e WHERE e.wedding_id = w.id) AS event_count,
      (SELECT COALESCE(SUM(amount),0) FROM payments y WHERE y.wedding_id = w.id AND y.paid_at IS NULL) AS due_amount,
      (SELECT COALESCE(SUM(amount),0) FROM payments y WHERE y.wedding_id = w.id AND y.paid_at IS NOT NULL) AS paid_amount
     FROM weddings w WHERE w.studio_id = ? ORDER BY w.start_date DESC, w.id DESC`
  ).bind(sid).all();
  const ids = weddings.map((w) => w.id);
  const events = await eventsWithCrew(env, ids);
  const { results: crew } = await env.DB.prepare('SELECT * FROM crew WHERE studio_id = ? ORDER BY name').bind(sid).all();
  const q = ids.map(() => '?').join(',') || 'NULL';
  const { results: tasks } = ids.length
    ? await env.DB.prepare(`SELECT * FROM tasks WHERE wedding_id IN (${q}) ORDER BY status = 'done', due_date, id`).bind(...ids).all()
    : { results: [] };
  const { results: payments } = ids.length
    ? await env.DB.prepare(`SELECT * FROM payments WHERE wedding_id IN (${q}) ORDER BY due_date`).bind(...ids).all()
    : { results: [] };
  const weekPhotos = ids.length
    ? (await env.DB.prepare(`SELECT COUNT(*) AS n FROM photos WHERE wedding_id IN (${q}) AND created_at > datetime('now','-7 days')`).bind(...ids).first()).n
    : 0;
  const { results: items } = await env.DB.prepare('SELECT * FROM calendar_items WHERE studio_id = ? ORDER BY date, time, id').bind(sid).all();
  return json({ studio, weddings, events, crew, tasks, payments, weekPhotos, items });
}

const STUDIO_TEXT = { name: 80, phone: 20, upi_id: 80, email: 120, city: 60, address: 200, website: 120, gstin: 20, invite_message: 500 };
async function updateStudio(req, env, user) {
  requirePhotographer(user);
  const b = await body(req);
  const sets = [], vals = [];
  for (const [k, max] of Object.entries(STUDIO_TEXT)) if (k in b) { sets.push(`${k} = ?`); vals.push(str(b[k], max)); }
  for (const k of ['guest_search', 'guest_download']) if (k in b) { sets.push(`${k} = ?`); vals.push(b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' ? 1 : 0); }
  if ('name' in b) need(str(b.name), 400, 'Please enter the studio name');
  if (b.upi_id) need(/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(str(b.upi_id)), 400, 'That UPI ID does not look right (example: yourstudio@okhdfc)');
  if (b.email) need(isEmail(str(b.email)), 400, 'Please enter a valid studio email');
  if (sets.length) await env.DB.prepare(`UPDATE studios SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, user.studio_id).run();
  return json({ ok: true });
}

async function updateAccount(req, env, user) {
  need(user, 401, 'Please log in');
  const b = await body(req);
  const name = str(b.name, 80), email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 20);
  need(name, 400, 'Please enter your name');
  need(isEmail(email), 400, 'Please enter a valid email');
  const other = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND id != ?').bind(email, user.id).first();
  need(!other, 409, 'Another account already uses this email');
  await env.DB.prepare('UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?').bind(name, email, phone, user.id).run();
  return json({ ok: true });
}
async function changePassword(req, env, user) {
  need(user, 401, 'Please log in');
  const b = await body(req);
  const u = await env.DB.prepare('SELECT password_hash, salt FROM users WHERE id = ?').bind(user.id).first();
  const { hash } = await hashPassword(String(b.current || ''), u.salt);
  need(safeEqual(hash, u.password_hash), 400, 'Your current password is not correct');
  const next = String(b.password || '');
  need(next.length >= 8, 400, 'The new password must be at least 8 characters');
  const h = await hashPassword(next);
  await env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(h.hash, h.salt, user.id).run();
  return json({ ok: true });
}

// ---------- calendar items (bookings, events, reminders) ----------
const KINDS = ['booking', 'event', 'reminder'];
async function saveItem(req, env, user, id) {
  requirePhotographer(user);
  const b = await body(req);
  if (id) need(await env.DB.prepare('SELECT 1 FROM calendar_items WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first(), 404, 'Not found');
  if (id && Object.keys(b).length === 1 && 'done' in b) {
    await env.DB.prepare('UPDATE calendar_items SET done = ? WHERE id = ?').bind(b.done ? 1 : 0, id).run();
    return json({ ok: true });
  }
  const title = str(b.title, 120), date = str(b.date, 10), kind = KINDS.includes(b.kind) ? b.kind : 'event';
  need(title, 400, 'Please enter a title');
  need(/^\d{4}-\d{2}-\d{2}$/.test(date), 400, 'Please pick a date');
  let wid = int(b.wedding_id) || null;
  if (wid) need(await env.DB.prepare('SELECT 1 FROM weddings WHERE id = ? AND studio_id = ?').bind(wid, user.studio_id).first(), 404, 'Wedding not found');
  const vals = [kind, title, date, str(b.time, 5), str(b.notes, 500), wid];
  if (id) {
    await env.DB.prepare('UPDATE calendar_items SET kind = ?, title = ?, date = ?, time = ?, notes = ?, wedding_id = ? WHERE id = ?').bind(...vals, id).run();
    return json({ ok: true });
  }
  const r = await env.DB.prepare('INSERT INTO calendar_items (kind, title, date, time, notes, wedding_id, studio_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id').bind(...vals, user.studio_id).first();
  return json({ id: r.id }, 201);
}

// ---------- all photos and storage ----------
async function allPhotos(env, user) {
  requirePhotographer(user);
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.wedding_id, p.event_id, p.width, p.height, p.face_count, e.name AS event_name,
            EXISTS(SELECT 1 FROM picks k WHERE k.wedding_id = p.wedding_id AND k.photo_id = p.id) AS picked
     FROM photos p JOIN weddings w ON w.id = p.wedding_id LEFT JOIN events e ON e.id = p.event_id
     WHERE w.studio_id = ? ORDER BY p.id DESC LIMIT 2000`
  ).bind(user.studio_id).all();
  return json(results);
}
async function storage(env, user) {
  requirePhotographer(user);
  const { results } = await env.DB.prepare(
    `SELECT w.id, w.couple, w.start_date, w.end_date, w.status,
       (SELECT COUNT(*) FROM photos p WHERE p.wedding_id = w.id) AS photos,
       (SELECT COALESCE(SUM(LENGTH(b.data)),0) FROM photo_blobs b JOIN photos p ON p.id = b.photo_id WHERE p.wedding_id = w.id)
         + (SELECT COALESCE(SUM(p.full_bytes + p.thumb_bytes),0) FROM photos p WHERE p.wedding_id = w.id AND p.blob_key != '') AS bytes,
       (SELECT COALESCE(SUM(LENGTH(b.data)),0) FROM photo_blobs b JOIN photos p ON p.id = b.photo_id WHERE p.wedding_id = w.id AND b.kind = 'thumb')
         + (SELECT COALESCE(SUM(p.thumb_bytes),0) FROM photos p WHERE p.wedding_id = w.id AND p.blob_key != '') AS thumb_bytes
     FROM weddings w WHERE w.studio_id = ? ORDER BY bytes DESC`
  ).bind(user.studio_id).all();
  const u = await uploadsOf(env, user.studio_id);
  // Room for the plan's stored photos at up to 2 MB each (compressed photos are usually well under 1 MB).
  const gb = Math.max(u.storage_gb, Math.ceil(u.stored / 500));
  return json({ weddings: results, quota_bytes: gb * 1024 ** 3, used_bytes: results.reduce((t, w) => t + w.bytes, 0), ...usageJson(u) });
}

const WEDDING_FIELDS = ['couple', 'city', 'venue', 'start_date', 'end_date', 'client_name', 'client_phone', 'client_email', 'status'];

async function createWedding(req, env, user) {
  requirePhotographer(user);
  const b = await body(req);
  const couple = str(b.couple, 80);
  need(couple, 400, 'Please enter a name');
  let code = randomCode();
  for (let i = 0; i < 5 && (await env.DB.prepare('SELECT 1 FROM weddings WHERE guest_code = ?').bind(code).first()); i++) code = randomCode();
  const w = await env.DB.prepare(
    `INSERT INTO weddings (studio_id, couple, city, venue, start_date, end_date, client_name, client_phone, client_email, package_amount, invite_token, guest_code, gallery_token, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(user.studio_id, couple, str(b.city, 60), str(b.venue, 120), str(b.start_date, 10), str(b.end_date, 10),
    str(b.client_name, 80), str(b.client_phone, 20), str(b.client_email, 120).toLowerCase(), int(b.package_amount), randomHex(16), code, randomHex(12), str(b.kind, 40) || 'Wedding').first();
  const fns = Array.isArray(b.functions) ? b.functions.map((f) => str(f, 40)).filter(Boolean).slice(0, 12) : [];
  if (fns.length) {
    await env.DB.batch(fns.map((f) => env.DB.prepare('INSERT INTO events (wedding_id, name, date, venue) VALUES (?, ?, ?, ?)').bind(w.id, f, str(b.start_date, 10), str(b.venue, 120))));
  }
  return json({ id: w.id }, 201);
}

async function weddingDetail(env, user, id) {
  await ownWedding(env, user, id);
  await ensureLinks(env, 'w.id = ?', id);
  const w = await env.DB.prepare(`SELECT w.*, ${LINK_KEYS} FROM weddings w WHERE w.id = ?`).bind(id).first();
  const events = await eventsWithCrew(env, [id]);
  const [{ results: payments }, { results: tasks }, { results: crew }, photos, guests] = await Promise.all([
    env.DB.prepare('SELECT * FROM payments WHERE wedding_id = ? ORDER BY due_date, id').bind(id).all(),
    env.DB.prepare("SELECT * FROM tasks WHERE wedding_id = ? ORDER BY status = 'done', due_date, id").bind(id).all(),
    env.DB.prepare('SELECT * FROM crew WHERE studio_id = ? ORDER BY name').bind(user.studio_id).all(),
    photoList(env, id),
    env.DB.prepare(
      `SELECT COUNT(*) AS guests, COALESCE(SUM(downloads),0) AS downloads,
        (SELECT COUNT(*) FROM guest_matches m JOIN guests g2 ON g2.id = m.guest_id WHERE g2.wedding_id = ?) AS matches
       FROM guests WHERE wedding_id = ?`
    ).bind(id, id).first(),
  ]);
  const { results: guestList } = await env.DB.prepare(
    `SELECT g.name, g.phone, g.downloads, g.created_at, (SELECT COUNT(*) FROM guest_matches m WHERE m.guest_id = g.id) AS found
     FROM guests g WHERE g.wedding_id = ? ORDER BY g.id DESC LIMIT 100`
  ).bind(id).all();
  const clientUser = w.client_user_id ? await env.DB.prepare('SELECT name, email FROM users WHERE id = ?').bind(w.client_user_id).first() : null;
  const uploads = usageJson(await uploadsOf(env, w.studio_id));
  return json({ wedding: w, events, payments, tasks, crew, photos, guests, guestList, clientUser, uploads });
}

async function updateWedding(req, env, user, id) {
  await ownWedding(env, user, id);
  const b = await body(req);
  const sets = [], vals = [];
  for (const f of WEDDING_FIELDS) if (f in b) { sets.push(`${f} = ?`); vals.push(str(b[f], 120)); }
  if ('package_amount' in b) { sets.push('package_amount = ?'); vals.push(int(b.package_amount)); }
  if ('cover_photo_id' in b) {
    const cid = int(b.cover_photo_id) || null;
    if (cid) need(await env.DB.prepare('SELECT 1 FROM photos WHERE id = ? AND wedding_id = ?').bind(cid, id).first(), 404, 'Photo not found');
    sets.push('cover_photo_id = ?'); vals.push(cid);
  }
  if ('gallery_title' in b) { sets.push('gallery_title = ?'); vals.push(str(b.gallery_title, 80)); }
  if ('gallery_subtitle' in b) { sets.push('gallery_subtitle = ?'); vals.push(str(b.gallery_subtitle, 80)); }
  if ('gallery_style' in b) { sets.push('gallery_style = ?'); vals.push(['ivory', 'sand', 'noir'].includes(b.gallery_style) ? b.gallery_style : 'ivory'); }
  const pick = (k, opts) => { if (k in b) { sets.push(k + ' = ?'); vals.push(opts.includes(b[k]) ? b[k] : opts[0]); } };
  pick('gallery_cover', ['inset', 'full', 'split', 'none']); pick('gallery_font', ['modern', 'classic']);
  pick('gallery_size', ['regular', 'large']); pick('gallery_gap', ['airy', 'tight']);
  pick('gallery_layout', ['masonry', 'feature', 'duo', 'pair', 'offset', 'grid', 'portrait', 'mosaic', 'rows', 'editorial', 'story']); pick('gallery_corner', ['square', 'soft']); pick('wm_pos', ['br', 'bc', 'bl', 'mr', 'c', 'ml', 'tr', 'tc', 'tl']);
  if ('wm_size' in b) { sets.push('wm_size = ?'); vals.push(Math.max(4, Math.min(60, int(b.wm_size) || 18))); }
  for (const k of ['wm_x', 'wm_y']) if (k in b) { sets.push(k + ' = ?'); vals.push(Math.max(-1, Math.min(100, Math.round(+b[k])))); }
  if ('wm_color' in b) { sets.push('wm_color = ?'); vals.push(/^#[0-9a-f]{6}$/i.test(b.wm_color || '') ? b.wm_color.toLowerCase() : ''); }
  if ('wm_opacity' in b) { sets.push('wm_opacity = ?'); vals.push(Math.max(5, Math.min(100, int(b.wm_opacity) || 70))); }
  if ('kind' in b) { sets.push('kind = ?'); vals.push(str(b.kind, 40) || 'Wedding'); }
  if ('gallery_focus' in b) { sets.push('gallery_focus = ?'); vals.push(Math.max(0, Math.min(100, int(b.gallery_focus)))); }
  for (const k of ['gallery_on', 'gallery_download', 'wm_on', 'wm_invert']) if (k in b) { sets.push(`${k} = ?`); vals.push(b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' ? 1 : 0); }
  if (sets.length) await env.DB.prepare(`UPDATE weddings SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  return json({ ok: true });
}

async function deleteWedding(env, user, id) {
  await ownWedding(env, user, id);
  const db = env.DB;
  await dropFiles(env, (await db.prepare("SELECT blob_key FROM photos WHERE wedding_id = ? AND blob_key != ''").bind(id).all()).results);
  await db.batch([
    db.prepare('DELETE FROM photo_blobs WHERE photo_id IN (SELECT id FROM photos WHERE wedding_id = ?)').bind(id),
    db.prepare('UPDATE calendar_items SET wedding_id = NULL WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM faces WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM photos WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM picks WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM guest_matches WHERE guest_id IN (SELECT id FROM guests WHERE wedding_id = ?)').bind(id),
    db.prepare('DELETE FROM guest_faces WHERE guest_id IN (SELECT id FROM guests WHERE wedding_id = ?)').bind(id),
    db.prepare('DELETE FROM guests WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM event_crew WHERE event_id IN (SELECT id FROM events WHERE wedding_id = ?)').bind(id),
    db.prepare('DELETE FROM events WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM tasks WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM payments WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM access_grants WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM access_links WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM access_visitors WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM weddings WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function setEventCrew(env, user, eventId, crewIds) {
  if (!Array.isArray(crewIds)) return;
  const ids = crewIds.map(int).filter(Boolean);
  const { results: own } = ids.length
    ? await env.DB.prepare(`SELECT id FROM crew WHERE studio_id = ? AND id IN (${ids.map(() => '?').join(',')})`).bind(user.studio_id, ...ids).all()
    : { results: [] };
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_crew WHERE event_id = ?').bind(eventId),
    ...own.map((c) => env.DB.prepare('INSERT INTO event_crew (event_id, crew_id) VALUES (?, ?)').bind(eventId, c.id)),
  ]);
}
async function createEvent(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  need(str(b.name), 400, 'Please name the function');
  const e = await env.DB.prepare('INSERT INTO events (wedding_id, name, date, time, venue, notes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(wid, str(b.name, 40), str(b.date, 10), str(b.time, 10), str(b.venue, 120), str(b.notes, 400)).first();
  await setEventCrew(env, user, e.id, b.crew);
  return json({ id: e.id }, 201);
}
async function ownEvent(env, user, id) {
  requirePhotographer(user);
  const e = await env.DB.prepare('SELECT e.* FROM events e JOIN weddings w ON w.id = e.wedding_id WHERE e.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(e, 404, 'Function not found');
  return e;
}
async function updateEvent(req, env, user, id) {
  const e = await ownEvent(env, user, id);
  const b = await body(req);
  await env.DB.prepare('UPDATE events SET name = ?, date = ?, time = ?, venue = ?, notes = ? WHERE id = ?')
    .bind(str(b.name ?? e.name, 40) || e.name, str(b.date ?? e.date, 10), str(b.time ?? e.time, 10), str(b.venue ?? e.venue, 120), str(b.notes ?? e.notes, 400), id).run();
  await setEventCrew(env, user, id, b.crew);
  return json({ ok: true });
}
async function deleteEvent(env, user, id) {
  await ownEvent(env, user, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_crew WHERE event_id = ?').bind(id),
    env.DB.prepare('UPDATE photos SET event_id = NULL WHERE event_id = ?').bind(id),
    env.DB.prepare('DELETE FROM events WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function createCrew(req, env, user) {
  requirePhotographer(user);
  const b = await body(req);
  need(str(b.name), 400, 'Please enter a name');
  need(!b.email || isEmail(str(b.email)), 400, 'Please enter a valid email');
  const c = await env.DB.prepare('INSERT INTO crew (studio_id, name, role, phone, email, notes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(user.studio_id, str(b.name, 60), str(b.role, 40) || 'Photographer', str(b.phone, 20), str(b.email, 120).toLowerCase(), str(b.notes, 300)).first();
  return json({ id: c.id }, 201);
}
async function updateCrew(req, env, user, id) {
  requirePhotographer(user);
  need(await env.DB.prepare('SELECT 1 FROM crew WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first(), 404, 'Team member not found');
  const b = await body(req);
  const sets = [], vals = [];
  const text = { name: 60, role: 40, phone: 20, email: 120, notes: 300 };
  for (const [k, max] of Object.entries(text)) if (k in b) { sets.push(`${k} = ?`); vals.push(str(b[k], max)); }
  if ('name' in b) need(str(b.name), 400, 'Please enter a name');
  if (b.email) need(isEmail(str(b.email)), 400, 'Please enter a valid email');
  if ('active' in b) { sets.push('active = ?'); vals.push(b.active ? 1 : 0); }
  if (sets.length) await env.DB.prepare(`UPDATE crew SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  return json({ ok: true });
}
async function deleteCrew(env, user, id) {
  requirePhotographer(user);
  const c = await env.DB.prepare('SELECT id FROM crew WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first();
  need(c, 404, 'Team member not found');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_crew WHERE crew_id = ?').bind(id),
    env.DB.prepare('UPDATE tasks SET crew_id = NULL WHERE crew_id = ?').bind(id),
    env.DB.prepare('DELETE FROM crew WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function createTask(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  need(str(b.title), 400, 'Please describe the task');
  const t = await env.DB.prepare('INSERT INTO tasks (wedding_id, crew_id, title, due_date) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(wid, int(b.crew_id) || null, str(b.title, 120), str(b.due_date, 10)).first();
  return json({ id: t.id }, 201);
}
async function ownTask(env, user, id) {
  requirePhotographer(user);
  const t = await env.DB.prepare('SELECT t.* FROM tasks t JOIN weddings w ON w.id = t.wedding_id WHERE t.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(t, 404, 'Task not found');
  return t;
}
async function updateTask(req, env, user, id) {
  const t = await ownTask(env, user, id);
  const b = await body(req);
  const status = ['todo', 'doing', 'done'].includes(b.status) ? b.status : t.status;
  const crewId = 'crew_id' in b ? int(b.crew_id) || null : t.crew_id;
  await env.DB.prepare('UPDATE tasks SET status = ?, crew_id = ?, title = ?, due_date = ? WHERE id = ?')
    .bind(status, crewId, str(b.title ?? t.title, 120) || t.title, str(b.due_date ?? t.due_date, 10), id).run();
  return json({ ok: true });
}

async function createPayment(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  const amount = int(b.amount);
  need(amount > 0, 400, 'Please enter an amount');
  const p = await env.DB.prepare('INSERT INTO payments (wedding_id, label, amount, due_date) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(wid, str(b.label, 60) || 'Payment', amount, str(b.due_date, 10)).first();
  return json({ id: p.id }, 201);
}
async function ownPayment(env, user, id) {
  requirePhotographer(user);
  const p = await env.DB.prepare('SELECT y.* FROM payments y JOIN weddings w ON w.id = y.wedding_id WHERE y.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(p, 404, 'Payment not found');
  return p;
}
async function updatePayment(req, env, user, id) {
  await ownPayment(env, user, id);
  const b = await body(req);
  await env.DB.prepare(`UPDATE payments SET paid_at = ${b.paid ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

async function uploadPhoto(req, env, user, wid) {
  const w = await ownWedding(env, user, wid);
  const form = await req.formData();
  const full = form.get('full'), thumb = form.get('thumb');
  need(full && thumb && typeof full !== 'string', 400, 'Missing photo');
  const fullBuf = await full.arrayBuffer(), thumbBuf = await thumb.arrayBuffer();
  need(fullBuf.byteLength <= MAX_FULL_BYTES && thumbBuf.byteLength <= 400_000, 413, 'Photo is too large');
  // Use one upload and check room to store it, in one atomic step (parallel uploads can't go over either limit).
  // Given back only if saving fails.
  const u = await uploadsOf(env, w.studio_id);
  const n = (x) => x.toLocaleString('en-IN');
  need(u.storedLeft > 0, 403, u.plan === 'free'
    ? `Your free plan stores up to ${n(u.stored)} photos. Upgrade to upload more.`
    : `Your plan stores up to ${n(u.stored)} photos at once. Delete some photos or upgrade to upload more.`);
  const counter = u.lifetime ? 'uploads_used' : 'period_uploads';
  const slot = randomHex(16), now = Date.now();
  const reserved = await env.DB.batch([
    env.DB.prepare(`INSERT INTO upload_slots (token, studio_id, expires_at)
      SELECT ?, id, ? FROM studios WHERE id = ? AND ${counter} < ?
      AND ${STORED_SQL} + (SELECT COUNT(*) FROM upload_slots WHERE studio_id = ? AND expires_at > ?) < ?`)
      .bind(slot, now + 600_000, w.studio_id, u.uploads, w.studio_id, w.studio_id, now, u.stored),
    env.DB.prepare(`UPDATE studios SET uploads_used = uploads_used + 1, period_uploads = period_uploads + ${u.lifetime ? 0 : 1}
      WHERE id = ? AND changes() = 1`).bind(w.studio_id),
  ]);
  if (!reserved[0].meta.changes) {
    const current = await uploadsOf(env, w.studio_id);
    if (current.uploadsLeft > 0) throw new HttpError(403, 'Photo storage is full or other uploads are still finishing. Wait for them to finish, delete photos or upgrade.');
    throw new HttpError(403, u.lifetime
      ? `You have used all ${n(u.uploads)} free photo uploads. Upgrade to upload more.`
      : `You have used all ${n(u.uploads)} photo uploads for this billing period. They renew on ${nextDay(u.period_end)}; upgrade to upload more now.`);
  }
  try { return await savePhoto(env, w, wid, form, fullBuf, thumbBuf, slot, u.stored); }
  catch (e) { await env.DB.prepare(`UPDATE studios SET uploads_used = MAX(0, uploads_used - 1), period_uploads = MAX(0, period_uploads - ${u.lifetime ? 0 : 1}) WHERE id = ?`).bind(w.studio_id).run(); throw e; }
  finally { await env.DB.prepare('DELETE FROM upload_slots WHERE token = ? OR expires_at <= ?').bind(slot, Date.now()).run(); }
}
async function savePhoto(env, w, wid, form, fullBuf, thumbBuf, slot, storedLimit) {
  let eventId = int(form.get('event_id')) || null;
  if (eventId) {
    const ok = await env.DB.prepare('SELECT 1 FROM events WHERE id = ? AND wedding_id = ?').bind(eventId, wid).first();
    if (!ok) eventId = null;
  }
  let faces = [];
  try { faces = JSON.parse(form.get('faces') || '[]'); } catch { faces = []; }
  faces = Array.isArray(faces) ? faces.slice(0, 60).map(b64ToDescriptor) : [];
  // Files go to the cloud bucket first, so a photo row never exists without its files.
  const key = s3On(env) ? `photos/${w.studio_id}/${wid}/${randomHex(12)}` : '';
  let p;
  try {
  if (key) {
    const writes = await Promise.allSettled([s3Put(env, `${key}-full.jpg`, fullBuf), s3Put(env, `${key}-thumb.jpg`, thumbBuf)]);
    const failed = writes.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
  // A slow/abandoned upload must not consume an expired reservation or exceed active storage.
  p = await env.DB.prepare(`INSERT INTO photos (wedding_id, event_id, filename, width, height, face_count, blob_key, full_bytes, thumb_bytes)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM upload_slots WHERE token = ? AND expires_at > ?)
      AND ${STORED_SQL} < ? RETURNING id`)
    .bind(wid, eventId, str(form.get('filename'), 120), int(form.get('width')), int(form.get('height')), faces.length, key, fullBuf.byteLength, thumbBuf.byteLength, slot, Date.now(), w.studio_id, storedLimit).first();
  need(p, 409, 'This upload could not reserve photo storage. Please try again.');
  const rows = [
    ...(key ? [] : [
      env.DB.prepare('INSERT INTO photo_blobs (photo_id, kind, data) VALUES (?, ?, ?)').bind(p.id, 'full', fullBuf),
      env.DB.prepare('INSERT INTO photo_blobs (photo_id, kind, data) VALUES (?, ?, ?)').bind(p.id, 'thumb', thumbBuf),
    ]),
    ...faces.map((d) => env.DB.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (?, ?, ?)').bind(p.id, wid, d.buffer)),
  ];
  if (rows.length) await env.DB.batch(rows);
  if (!w.cover_photo_id) await env.DB.prepare('UPDATE weddings SET cover_photo_id = ? WHERE id = ?').bind(p.id, wid).run();
  return json({ id: p.id, faces: faces.length }, 201);
  } catch (e) {
    if (p) await env.DB.batch([
      env.DB.prepare('DELETE FROM photo_blobs WHERE photo_id = ?').bind(p.id),
      env.DB.prepare('DELETE FROM faces WHERE photo_id = ?').bind(p.id),
      env.DB.prepare('UPDATE weddings SET cover_photo_id = NULL WHERE cover_photo_id = ?').bind(p.id),
      env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(p.id),
    ]);
    if (key) await s3Delete(env, [`${key}-full.jpg`, `${key}-thumb.jpg`]).catch((err) => console.error('upload cleanup failed', err));
    throw e;
  }
}
async function deletePhoto(env, user, id) {
  requirePhotographer(user);
  const p = await env.DB.prepare('SELECT p.id, p.wedding_id, p.blob_key FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE p.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(p, 404, 'Photo not found');
  await dropFiles(env, [p]);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM photo_blobs WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM faces WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM picks WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM guest_matches WHERE photo_id = ?').bind(id),
    env.DB.prepare('UPDATE weddings SET cover_photo_id = NULL WHERE cover_photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function servePhoto(req, env, user, id, kind, url, ctx) {
  need(kind === 'full' || kind === 'thumb', 404, 'Not found');
  // Only a logged-in person with live access gets the file; the address alone is never enough.
  need(user, 401, 'Please log in');
  const p = await env.DB.prepare(
    `SELECT p.id, p.wedding_id, p.event_id, p.blob_key, w.studio_id, w.gallery_on, w.gallery_download, w.cover_photo_id, s.guest_download,
       EXISTS(SELECT 1 FROM users u WHERE u.studio_id = w.studio_id AND u.email LIKE '%@demo.local') AS demo
     FROM photos p JOIN weddings w ON w.id = p.wedding_id JOIN studios s ON s.id = w.studio_id WHERE p.id = ?`
  ).bind(id).first();
  need(p, 404, 'Not found');
  const a = await accessFor(env, user, { id: p.wedding_id, studio_id: p.studio_id });
  need(a, 403, 'Not allowed');
  const dl = !!url.searchParams.get('download');
  let ok = a.owner, canDl = a.owner;
  if (!ok && a.view && p.gallery_on && (eventOk(a, p.event_id) || (kind === 'thumb' && p.id === p.cover_photo_id))) { ok = eventOk(a, p.event_id) || !dl; canDl = a.download && !!p.gallery_download && eventOk(a, p.event_id); }
  if ((!ok || (dl && !canDl)) && a.search) {
    const g = await guestFor(env, user, { id: p.wedding_id });
    const m = g && (await env.DB.prepare('SELECT 1 FROM guest_matches WHERE guest_id = ? AND photo_id = ?').bind(g.id, id).first());
    if (m) { ok = true; canDl = canDl || (a.download && !!p.guest_download); }
  }
  need(ok, 403, 'Not allowed');
  if (dl) need(canDl, 403, 'Downloads are turned off for this gallery');
  const file = await photoFile(env, id, kind);
  need(file, 404, 'Not found');
  // Older photos still in the database move to the cloud bucket in the background (not the demo's samples).
  if (!p.blob_key && !p.demo && s3On(env) && ctx) ctx.waitUntil(moveToCloud(env, id, p.studio_id, p.wedding_id).catch((e) => console.error('move to cloud', id, e)));
  const headers = { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300', vary: 'cookie' };
  if (dl) headers['content-disposition'] = `attachment; filename="photo-${id}.jpg"`;
  return new Response(file, { headers });
}

// ---------- watermark: one transparent PNG logo per studio ----------
// What a gallery or guest page needs to draw the watermark (w has the project's wm_* and the studio's watermark_v).
function wmInfo(w) {
  return { wm_on: w.wm_on && w.watermark_v ? 1 : 0, wm_src: w.watermark_v ? `/api/watermark/${w.studio_id}?v=${w.watermark_v}` : '', wm_size: w.wm_size, wm_pos: w.wm_pos, wm_opacity: w.wm_opacity, wm_x: w.wm_x, wm_y: w.wm_y, wm_color: w.wm_color, wm_invert: w.wm_invert };
}
async function saveWatermark(req, env, user) {
  requirePhotographer(user);
  const buf = await req.arrayBuffer();
  const sig = new Uint8Array(buf.slice(0, 8));
  need(buf.byteLength > 0 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => sig[i] === x), 400, 'Please choose a PNG file');
  need(buf.byteLength <= 2 * 1024 * 1024, 400, 'The logo must be 2 MB or smaller');
  await env.DB.prepare('UPDATE studios SET watermark = ?, watermark_v = watermark_v + 1 WHERE id = ?').bind(buf, user.studio_id).run();
  const s = await env.DB.prepare('SELECT watermark_v FROM studios WHERE id = ?').bind(user.studio_id).first();
  return json({ watermark_v: s.watermark_v });
}
async function removeWatermark(env, user) {
  requirePhotographer(user);
  await env.DB.prepare('UPDATE studios SET watermark = NULL, watermark_v = 0 WHERE id = ?').bind(user.studio_id).run();
  return json({ watermark_v: 0 });
}
async function serveWatermark(env, sid) {
  const s = await env.DB.prepare('SELECT watermark FROM studios WHERE id = ?').bind(sid).first();
  need(s && s.watermark, 404, 'Not found');
  return new Response(toBytes(s.watermark), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } });
}

// ---------- shareable gallery (/p/<token>) ----------
async function galleryView(env, user, token) {
  need(/^[a-f0-9]{24}$/.test(token), 404, 'Gallery not found');
  const w = await env.DB.prepare(
    `SELECT w.*, s.name AS studio, s.website AS studio_website, s.phone AS studio_phone, s.watermark_v FROM weddings w JOIN studios s ON s.id = w.studio_id WHERE w.gallery_token = ?`
  ).bind(token).first();
  need(w, 404, 'Gallery not found');
  need(user, 401, 'This gallery is private. Please log in to see it.');
  const a = await accessFor(env, user, w);
  need(a, 403, "You don't have access to this gallery yet");
  need(a.owner || a.view, 403, a.search ? 'Find your photos with a selfie instead' : "You don't have access to this gallery yet");
  need(a.owner || w.gallery_on, 404, 'This gallery is not shared yet');
  const client = !a.owner && a.select;
  const picks = client ? (await env.DB.prepare('SELECT photo_id FROM picks WHERE wedding_id = ?').bind(w.id).all()).results.map((r) => r.photo_id) : [];
  const { results: all } = await env.DB.prepare('SELECT id, event_id, width, height FROM photos WHERE wedding_id = ? ORDER BY event_id IS NULL, id').bind(w.id).all();
  const photos = all.filter((p) => eventOk(a, p.event_id));
  const { results: events } = await env.DB.prepare('SELECT id, name, date FROM events WHERE wedding_id = ? ORDER BY date, time, id').bind(w.id).all();
  const used = new Set(photos.map((p) => p.event_id));
  const coverId = w.cover_photo_id && all.some((p) => p.id === w.cover_photo_id) ? w.cover_photo_id : photos[0]?.id || null;
  return json({
    title: w.gallery_title || w.couple, subtitle: w.gallery_subtitle, couple: w.couple, start_date: w.start_date, end_date: w.end_date, city: w.city,
    studio: w.studio, studio_website: w.studio_website, style: w.gallery_style, focus: w.gallery_focus, cover: w.gallery_cover, font: w.gallery_font, size: w.gallery_size, gap: w.gallery_gap, layout: w.gallery_layout, corner: w.gallery_corner, kind: w.kind,
    ...wmInfo(w),
    download: !!w.gallery_download && (a.owner || a.download),
    cover_id: coverId, shared: !!w.gallery_on, preview: a.owner && !w.gallery_on,
    sections: events.filter((e) => used.has(e.id)).map((e) => ({ id: e.id, name: e.name })), photos,
    client, picks, picks_sent: client ? !!w.picks_submitted_at : false, guest_link: !a.owner && a.search ? '/g/' + w.guest_code : '',
  });
}
// The client sends their favourites from the gallery (client link carries the private key).
async function gallerySendPicks(req, env, user, token) {
  const b = await body(req);
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE gallery_token = ?').bind(token).first();
  need(w, 404, 'Gallery not found');
  need(user, 401, 'Please log in');
  const a = await accessFor(env, user, w);
  need(a && !a.owner && a.select && w.gallery_on, 403, 'Only the client can send favourites');
  need(!w.picks_submitted_at, 409, 'Your favourites were already sent');
  const { results } = await env.DB.prepare('SELECT id, event_id FROM photos WHERE wedding_id = ?').bind(w.id).all();
  const valid = new Set(results.filter((r) => eventOk(a, r.event_id)).map((r) => r.id));
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number))].filter((id) => valid.has(id));
  need(ids.length > 0, 400, 'Tap the heart on at least one photo first');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM picks WHERE wedding_id = ?').bind(w.id),
    ...ids.map((id) => env.DB.prepare('INSERT INTO picks (wedding_id, photo_id) VALUES (?, ?)').bind(w.id, id)),
    env.DB.prepare("UPDATE weddings SET picks_submitted_at = datetime('now'), status = 'editing' WHERE id = ?").bind(w.id),
    env.DB.prepare('INSERT INTO tasks (wedding_id, title, due_date) VALUES (?, ?, ?)').bind(w.id, `Edit ${ids.length} photos picked by the couple`, ''),
  ]);
  return json({ ok: true, picks: ids.length });
}

// ---------- couple (client) ----------
async function clientHome(env, user) {
  need(user, 401, 'Please log in');
  need(user.role === 'client', 403, 'Only clients can do this');
  const linked = await env.DB.prepare('SELECT id FROM weddings WHERE client_user_id = ? LIMIT 1').bind(user.id).first();
  if (!linked) {
    // Signed up on their own: no photographer has linked them yet.
    const profile = await env.DB.prepare('SELECT event_name, event_kind, event_date, city, photographer FROM client_profiles WHERE user_id = ?').bind(user.id).first();
    // Galleries this person was given access to (clients/hosts and guests who joined by link).
    const { results: links } = await env.DB.prepare(
      `SELECT l.*, w.gallery_token, w.guest_code, w.gallery_on FROM access_grants g JOIN access_links l ON l.id = g.link_id JOIN weddings w ON w.id = g.wedding_id
       WHERE g.user_id = ? AND g.revoked_at IS NULL AND l.revoked_at IS NULL AND (l.expires_on = '' OR l.expires_on >= date('now')) ORDER BY g.id DESC`
    ).bind(user.id).all();
    return json({ wedding: null, profile: profile || null, access: links.map((l) => ({ dest: linkDest(l) })) });
  }
  const w = await clientWedding(env, user);
  const studio = await env.DB.prepare('SELECT name, phone, upi_id FROM studios WHERE id = ?').bind(w.studio_id).first();
  const events = await eventsWithCrew(env, [w.id]);
  const { results: payments } = await env.DB.prepare('SELECT * FROM payments WHERE wedding_id = ? ORDER BY due_date, id').bind(w.id).all();
  const photos = await photoList(env, w.id);
  const { invite_token, ...safe } = w;
  return json({ wedding: safe, studio, events, payments, photos });
}
async function togglePick(req, env, user, photoId) {
  const w = await clientWedding(env, user);
  need(!w.picks_submitted_at, 409, 'Your picks were already sent to the studio');
  const p = await env.DB.prepare('SELECT id FROM photos WHERE id = ? AND wedding_id = ?').bind(photoId, w.id).first();
  need(p, 404, 'Photo not found');
  const b = await body(req);
  if (b.picked) await env.DB.prepare('INSERT OR IGNORE INTO picks (wedding_id, photo_id) VALUES (?, ?)').bind(w.id, photoId).run();
  else await env.DB.prepare('DELETE FROM picks WHERE wedding_id = ? AND photo_id = ?').bind(w.id, photoId).run();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM picks WHERE wedding_id = ?').bind(w.id).first();
  return json({ ok: true, picks: n.n });
}
async function submitPicks(env, user) {
  const w = await clientWedding(env, user);
  need(!w.picks_submitted_at, 409, 'Your picks were already sent');
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM picks WHERE wedding_id = ?').bind(w.id).first()).n;
  need(n > 0, 400, 'Pick at least one photo first');
  await env.DB.batch([
    env.DB.prepare("UPDATE weddings SET picks_submitted_at = datetime('now'), status = 'editing' WHERE id = ?").bind(w.id),
    env.DB.prepare('INSERT INTO tasks (wedding_id, title, due_date) VALUES (?, ?, ?)').bind(w.id, `Edit ${n} photos picked by the couple`, ''),
  ]);
  return json({ ok: true, picks: n });
}
async function clientMarkPaid(env, user, id) {
  const w = await clientWedding(env, user);
  const p = await env.DB.prepare('SELECT id FROM payments WHERE id = ? AND wedding_id = ?').bind(id, w.id).first();
  need(p, 404, 'Payment not found');
  await env.DB.prepare("UPDATE payments SET client_marked_paid_at = datetime('now') WHERE id = ?").bind(id).run();
  return json({ ok: true });
}
async function reopenPicks(env, user, wid) {
  await ownWedding(env, user, wid);
  await env.DB.prepare('UPDATE weddings SET picks_submitted_at = NULL WHERE id = ?').bind(wid).run();
  return json({ ok: true });
}

// ---------- guests ----------
async function weddingByCode(env, code) {
  const w = await env.DB.prepare(
    `SELECT w.id, w.studio_id, w.gallery_on, w.gallery_download, w.couple, w.city, w.venue, w.start_date, w.end_date, w.cover_photo_id, s.name AS studio, s.phone AS studio_phone, s.guest_search, s.guest_download, s.watermark_v, w.wm_on, w.wm_size, w.wm_pos, w.wm_opacity, w.wm_x, w.wm_y, w.wm_color, w.wm_invert, CASE WHEN w.gallery_on = 1 THEN w.gallery_token ELSE '' END AS gallery_link,
      (SELECT COUNT(*) FROM photos p WHERE p.wedding_id = w.id) AS photo_count
     FROM weddings w JOIN studios s ON s.id = w.studio_id WHERE w.guest_code = ?`
  ).bind(String(code).toUpperCase()).first();
  need(w, 404, 'We could not find this wedding. Check the code and try again.');
  return w;
}
// Guest pages need a logged-in person with live access to this project.
async function guestAccess(env, user, code) {
  const w = await weddingByCode(env, code);
  need(user, 401, 'Please log in to find your photos.');
  const a = await accessFor(env, user, w);
  need(a && (a.search || a.view), 403, "You don't have access to these photos yet. Ask your photographer for an access link.");
  return { w, a };
}
async function guestInfo(env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  const { id: _i, studio_id: _s, cover_photo_id, gallery_link, gallery_on: _g, gallery_download: _d, watermark_v: _v, wm_on: _o, wm_size: _z, wm_pos: _p, wm_opacity: _y, wm_x: _x, wm_y: _yy, wm_color: _c, wm_invert: _n, ...pub } = w;
  return json({ ...pub, ...wmInfo(w), has_cover: !!cover_photo_id || w.photo_count > 0, guest_search: !!(w.guest_search && a.search), guest_download: !!(w.guest_download && a.download),
    gallery_link: a.view && w.gallery_on ? gallery_link : '' });
}
async function guestCover(env, user, code) {
  const { w } = await guestAccess(env, user, code);
  const pid = w.cover_photo_id || (await env.DB.prepare('SELECT id FROM photos WHERE wedding_id = ? ORDER BY id LIMIT 1').bind(w.id).first())?.id;
  need(pid, 404, 'No cover');
  const file = await photoFile(env, pid, 'thumb');
  need(file, 404, 'No cover');
  return new Response(file, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300', vary: 'cookie' } });
}
async function refreshMatches(env, guest) {
  const { results: mine } = await env.DB.prepare('SELECT descriptor FROM guest_faces WHERE guest_id = ?').bind(guest.id).all();
  const targets = mine.map((m) => asFloats(m.descriptor));
  const { results: faces } = await env.DB.prepare('SELECT photo_id, descriptor FROM faces WHERE wedding_id = ?').bind(guest.wedding_id).all();
  const hits = new Set();
  for (const f of faces) {
    if (hits.has(f.photo_id)) continue;
    const d = asFloats(f.descriptor);
    if (targets.some((t) => distance(t, d) < MATCH_THRESHOLD)) hits.add(f.photo_id);
  }
  const stmts = [...hits].map((pid) => env.DB.prepare('INSERT OR IGNORE INTO guest_matches (guest_id, photo_id) VALUES (?, ?)').bind(guest.id, pid));
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.event_id, p.width, p.height, e.name AS event_name FROM guest_matches m JOIN photos p ON p.id = m.photo_id
     LEFT JOIN events e ON e.id = p.event_id WHERE m.guest_id = ? ORDER BY p.id`
  ).bind(guest.id).all();
  return results;
}
async function guestSearch(req, env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  need(a.search, 403, 'Photo search is not part of your access.');
  need(w.guest_search, 403, 'The studio has turned off photo search for now. Please check back later.');
  const b = await body(req);
  need(b.consent === true, 400, 'Please agree to the use of your selfie first.');
  const desc = b64ToDescriptor(b.descriptor);
  need(new Float32Array(desc.buffer).every(Number.isFinite), 400, 'That selfie could not be read. Please try again.');
  let guest = await guestFor(env, user, w);
  if (!guest) {
    const v = visitorFor(user, w.id);
    guest = await env.DB.prepare('INSERT INTO guests (wedding_id, user_id, visitor_id, token_hash, name, phone) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .bind(w.id, v ? null : user.id, v ? v.id : null, await sha256(randomHex(24)), str(b.name, 60) || user.name, str(b.phone, 20) || user.phone || '').first();
  }
  await env.DB.prepare("UPDATE guests SET consent_at = datetime('now') WHERE id = ?").bind(guest.id).run();
  const count = (await env.DB.prepare('SELECT COUNT(*) AS n FROM guest_faces WHERE guest_id = ?').bind(guest.id).first()).n;
  need(count < 8, 400, 'You can add up to 8 people');
  await env.DB.prepare('INSERT INTO guest_faces (guest_id, label, descriptor) VALUES (?, ?, ?)').bind(guest.id, str(b.label, 30) || 'me', desc.buffer).run();
  const photos = await refreshMatches(env, guest);
  return json({ token: 'account', photos, people: count + 1 });
}
async function guestMe(env, user, code) {
  const { w } = await guestAccess(env, user, code);
  const g = await guestFor(env, user, w);
  need(g, 404, 'No selfie yet');
  const photos = await refreshMatches(env, g);
  const people = (await env.DB.prepare('SELECT COUNT(*) AS n FROM guest_faces WHERE guest_id = ?').bind(g.id).first()).n;
  need(people > 0, 404, 'No selfie yet');
  return json({ photos, people, name: g.name });
}
// The guest deletes their selfie data: face codes, matches and their guest entry for this project.
async function guestForget(env, user, code) {
  const { w } = await guestAccess(env, user, code);
  const g = await guestFor(env, user, w);
  if (g) await env.DB.batch([
    env.DB.prepare('DELETE FROM guest_matches WHERE guest_id = ?').bind(g.id),
    env.DB.prepare('DELETE FROM guest_faces WHERE guest_id = ?').bind(g.id),
    env.DB.prepare('DELETE FROM guests WHERE id = ?').bind(g.id),
  ]);
  return json({ ok: true });
}
async function guestDownloaded(req, env, user, code) {
  const { w } = await guestAccess(env, user, code);
  const g = await guestFor(env, user, w);
  need(g, 404, 'Not found');
  const b = await body(req);
  await env.DB.prepare('UPDATE guests SET downloads = downloads + ? WHERE id = ?').bind(Math.min(int(b.count), 1000), g.id).run();
  return json({ ok: true });
}

// ---------- router ----------
async function api(req, env, url, ctx) {
  const p = url.pathname.replace(/^\/api/, '');
  const m = req.method;
  const user = await currentUser(req, env);
  // Who is looking at a gallery, guest page or photo: a logged-in account, or a visitor who entered a key.
  const gallery = /^\/(photos\/\d+\/(full|thumb)|gallery\/|g\/)/.test(p);
  const visitor = gallery && user?.role !== 'photographer' ? await currentVisitor(req, env) : null;
  const viewer = user ? { ...user, list: visitor?.list || [] } : visitor;
  let r;
  const id = (re) => ((r = p.match(re)) ? parseInt(r[1], 10) : null);

  if (p === '/signup' && m === 'POST') return signup(req, env);
  if (p === '/sales' && m === 'POST') { const b = await body(req); need(str(b.name) && str(b.contact), 400, 'Please add your name and email or phone.');
    await env.DB.prepare('INSERT INTO sales_requests (name, contact, company, message) VALUES (?, ?, ?, ?)').bind(str(b.name, 80), str(b.contact, 120), str(b.company, 120), str(b.message, 2000)).run(); return json({ ok: true }); }
  if (p === '/login' && m === 'POST') return login(req, env);
  if (p === '/logout' && m === 'POST') return logout(req, env);
  if (p === '/demo' && m === 'POST') return demo(req, env, user);
  if ((r = p.match(/^\/watermark\/(\d+)$/)) && m === 'GET') return serveWatermark(env, +r[1]);
  if (p === '/studio/watermark' && m === 'POST') return saveWatermark(req, env, user);
  if (p === '/studio/watermark' && m === 'DELETE') return removeWatermark(env, user);
  if (p === '/me' && m === 'GET') { if (isDemo(user)) await repairDemo(req, env, user); return me(user, env); }
  if ((r = p.match(/^\/invite\/([a-f0-9]{32})$/))) {
    if (m === 'GET') { const w = await readInvite(env, r[1]); return json({ ...w, taken: !!w.client_user_id }); }
    if (m === 'POST') return acceptInvite(req, env, r[1]);
  }

  if (p === '/overview' && m === 'GET') return overview(env, user);
  if (p === '/studio' && m === 'PATCH') return updateStudio(req, env, user);
  if (p === '/account' && m === 'PATCH') return updateAccount(req, env, user);
  if (p === '/account/password' && m === 'POST') return changePassword(req, env, user);
  if (p === '/calendar' && m === 'POST') return saveItem(req, env, user, 0);
  if ((r = p.match(/^\/calendar\/(\d+)$/))) {
    if (m === 'PATCH') return saveItem(req, env, user, +r[1]);
    if (m === 'DELETE') { requirePhotographer(user); await env.DB.prepare('DELETE FROM calendar_items WHERE id = ? AND studio_id = ?').bind(+r[1], user.studio_id).run(); return json({ ok: true }); }
  }
  if (p === '/photos' && m === 'GET') return allPhotos(env, user);
  if (p === '/storage' && m === 'GET') return storage(env, user);
  // Local tests only (never set on the live site): change the logged-in photographer's plan as a payment would.
  if (p === '/dev/plan' && m === 'POST' && env.DEV_PLAN_TOOLS === '1') { requirePhotographer(user); const b = await body(req); await applyPlan(env, user.studio_id, b.kind, b); return json(usageJson(await uploadsOf(env, user.studio_id))); }
  if (p === '/weddings' && m === 'POST') return createWedding(req, env, user);
  if (id(/^\/weddings\/(\d+)$/) !== null) {
    const wid = id(/^\/weddings\/(\d+)$/);
    if (m === 'GET') return weddingDetail(env, user, wid);
    if (m === 'PATCH') return updateWedding(req, env, user, wid);
    if (m === 'DELETE') return deleteWedding(env, user, wid);
  }
  if ((r = p.match(/^\/weddings\/(\d+)\/(events|tasks|payments|photos|reopen-picks)$/))) {
    const wid = parseInt(r[1], 10), what = r[2];
    if (what === 'events' && m === 'POST') return createEvent(req, env, user, wid);
    if (what === 'tasks' && m === 'POST') return createTask(req, env, user, wid);
    if (what === 'payments' && m === 'POST') return createPayment(req, env, user, wid);
    if (what === 'photos' && m === 'POST') return uploadPhoto(req, env, user, wid);
    if (what === 'photos' && m === 'GET') { await weddingForViewer(env, user, wid); return json(await photoList(env, wid)); }
    if (what === 'reopen-picks' && m === 'POST') return reopenPicks(env, user, wid);
  }
  if ((r = p.match(/^\/events\/(\d+)$/))) {
    if (m === 'PATCH') return updateEvent(req, env, user, +r[1]);
    if (m === 'DELETE') return deleteEvent(env, user, +r[1]);
  }
  if (p === '/crew' && m === 'POST') return createCrew(req, env, user);
  if ((r = p.match(/^\/crew\/(\d+)$/)) && m === 'DELETE') return deleteCrew(env, user, +r[1]);
  if ((r = p.match(/^\/crew\/(\d+)$/)) && m === 'PATCH') return updateCrew(req, env, user, +r[1]);
  if ((r = p.match(/^\/tasks\/(\d+)$/))) {
    if (m === 'PATCH') return updateTask(req, env, user, +r[1]);
    if (m === 'DELETE') { await ownTask(env, user, +r[1]); await env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(+r[1]).run(); return json({ ok: true }); }
  }
  if ((r = p.match(/^\/payments\/(\d+)$/))) {
    if (m === 'PATCH') return updatePayment(req, env, user, +r[1]);
    if (m === 'DELETE') { await ownPayment(env, user, +r[1]); await env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(+r[1]).run(); return json({ ok: true }); }
  }
  if ((r = p.match(/^\/photos\/(\d+)$/)) && m === 'DELETE') return deletePhoto(env, user, +r[1]);
  if ((r = p.match(/^\/photos\/(\d+)\/(full|thumb)$/)) && m === 'GET') return servePhoto(req, env, viewer, +r[1], r[2], url, ctx);

  if ((r = p.match(/^\/gallery\/([a-f0-9]{24})$/)) && m === 'GET') return galleryView(env, viewer, r[1]);
  if (p === '/enter' && m === 'POST') return enterWithKey(req, env);
  if ((r = p.match(/^\/access-visitors\/(\d+)$/)) && m === 'PATCH') return updateVisitor(req, env, user, +r[1]);
  if ((r = p.match(/^\/weddings\/(\d+)\/keys$/)) && m === 'POST') return generateKey(req, env, user, +r[1]);
  if ((r = p.match(/^\/weddings\/(\d+)\/access$/))) {
    if (m === 'GET') return listLinks(env, user, +r[1]);
    if (m === 'POST') return createLink(req, env, user, +r[1]);
  }
  if ((r = p.match(/^\/access-links\/(\d+)$/)) && m === 'PATCH') return updateLink(req, env, user, +r[1]);
  if ((r = p.match(/^\/access-grants\/(\d+)$/)) && m === 'PATCH') return updateGrant(req, env, user, +r[1]);
  if ((r = p.match(/^\/gallery\/([a-f0-9]{24})\/picks$/)) && m === 'POST') return gallerySendPicks(req, env, viewer, r[1]);
  if (p === '/client' && m === 'GET') return clientHome(env, user);
  if ((r = p.match(/^\/picks\/(\d+)$/)) && m === 'POST') return togglePick(req, env, user, +r[1]);
  if (p === '/client/picks/submit' && m === 'POST') return submitPicks(env, user);
  if ((r = p.match(/^\/client\/payments\/(\d+)\/paid$/)) && m === 'POST') return clientMarkPaid(env, user, +r[1]);

  if ((r = p.match(/^\/g\/([A-Za-z0-9]{4,12})(\/[a-z]+)?$/))) {
    const code = r[1].toUpperCase(), sub = r[2] || '';
    if (sub === '' && m === 'GET') return guestInfo(env, viewer, code);
    if (sub === '/cover' && m === 'GET') return guestCover(env, viewer, code);
    if (sub === '/search' && m === 'POST') return guestSearch(req, env, viewer, code);
    if (sub === '/me' && m === 'GET') return guestMe(env, viewer, code);
    if (sub === '/me' && m === 'DELETE') return guestForget(env, viewer, code);
    if (sub === '/downloaded' && m === 'POST') return guestDownloaded(req, env, viewer, code);
  }
  return fail(404, 'Not found');
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        ctx?.waitUntil(sweepPhotos(env).catch((e) => console.error('photo sweep', e)));
        return await api(req, env, url, ctx);
      } catch (e) {
        if (e instanceof HttpError) return fail(e.status, e.message);
        console.error(e);
        return fail(500, 'Something went wrong. Please try again.');
      }
    }
    const res = await env.ASSETS.fetch(req);
    if (res.status === 404 && req.method === 'GET' && !url.pathname.includes('.')) {
      return env.ASSETS.fetch(new Request(new URL('/', url), req));
    }
    return res;
  },
};
