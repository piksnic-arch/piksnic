// Live Camera Upload end to end: camera logins, the FTP/FTPS relay, faces, duplicates, retries, turning off.
// Needs a local copy of the app with a test bucket and LIVE_FTP_HOST set, e.g.
//   wrangler dev --port 8791 --var S3_ENDPOINT:… --var DEV_PLAN_TOOLS:1 --var LIVE_FTP_HOST:127.0.0.1 --var LIVE_FTP_PORT:2121
// Run: BASE=http://127.0.0.1:8791 node tests/live-upload.mjs   (needs curl with FTP and openssl)
import assert from 'node:assert/strict';
import { spawn, execFileSync, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8791';
const FTP_PORT = +(process.env.FTP_PORT || 2121);
const root = new URL('..', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'pk-live-'));
const tag = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { cookie = '', method = 'GET', data, form, headers = {} } = {}) {
  const h = { cookie, origin: BASE, ...headers };
  let body;
  if (form) body = form; else if (data !== undefined) { h['content-type'] = 'application/json'; body = JSON.stringify(data); }
  return fetch(BASE + '/api' + path, { method, headers: h, body });
}
const ok = async (r, label) => { const t = await r.text(); assert.ok(r.status < 300, `${label}: HTTP ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
async function signup(name) {
  const r = await call('/signup', { method: 'POST', data: { role: 'photographer', name: `${name} Owner`, studio: `${name} Studio`, email: `${name.toLowerCase()}-${tag}@example.test`, password: 'correct horse battery' } });
  assert.equal(r.status, 201, `${name} signup`);
  return r.headers.get('set-cookie').split(';')[0];
}
const basic = (u, p) => ({ authorization: 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64') });

// A proxy in front of the app that fails the first two relay uploads (to prove automatic retries).
let failUploads = 2, uploadCalls = 0;
const proxy = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  if (req.url === '/api/live/relay/upload') { uploadCalls++; if (failUploads > 0) { failUploads--; res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{"error":"Temporarily unavailable"}'); } }
  const r = await fetch(BASE + req.url, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k))), body: chunks.length ? Buffer.concat(chunks) : undefined });
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(0, '127.0.0.1');
await new Promise((r) => proxy.once('listening', r));

// Self-signed certificate for FTPS.
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(tmp, 'key.pem'), '-out', join(tmp, 'cert.pem'), '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
const relayLog = [];
const relay = spawn(process.execPath, ['server.js'], {
  cwd: join(root, 'relay'),
  env: { ...process.env, PIKSNIC_URL: `http://127.0.0.1:${proxy.address().port}`, FTP_PORT: String(FTP_PORT), FTP_BIND: '127.0.0.1', PASV_URL: '127.0.0.1',
    PASV_MIN: '30200', PASV_MAX: '30220', SPOOL_DIR: join(tmp, 'spool'), TLS_CERT: join(tmp, 'cert.pem'), TLS_KEY: join(tmp, 'key.pem'), HEALTH_PORT: '8799' },
});
relay.stdout.on('data', (d) => relayLog.push(String(d))); relay.stderr.on('data', (d) => relayLog.push(String(d)));
const cleanup = () => { relay.kill(); proxy.close(); };
process.on('exit', cleanup);
for (let i = 0; i < 60 && !relayLog.join('').includes('FTP listening'); i++) await sleep(250);
assert.ok(relayLog.join('').includes('FTP listening'), 'relay starts: ' + relayLog.join(''));

const ftp = (file, user, pass, { tls = false, name } = {}) => {
  const args = ['-sS', '--max-time', '30', '-T', file, `ftp://127.0.0.1:${FTP_PORT}/DCIM/100CANON/${name || ''}`, '--user', `${user}:${pass}`, '--ftp-create-dirs'];
  if (tls) args.push('--ssl-reqd', '-k');
  // Async on purpose: the test's own proxy must keep answering the relay while curl runs.
  return new Promise((res) => execFile('curl', args, (err, _out, stderr) => res(err ? String(stderr || err.message) : true)));
};
async function waitFor(fn, label, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${label}\n${relayLog.join('').slice(-2000)}`); await sleep(1000); }
}

try {
  const a = await signup('LiveA'), b = await signup('LiveB');
  const w = await ok(await call('/weddings', { cookie: a, method: 'POST', data: { couple: `Live ${tag}`, city: 'Pune', start_date: '2026-12-10', end_date: '2026-12-11' } }), 'project');
  const wid = w.id;
  const ev = await ok(await call(`/weddings/${wid}/events`, { cookie: a, method: 'POST', data: { name: 'Sangeet', date: '2026-12-10' } }), 'section');

  // Camera login, scoped to the project and the section.
  let live = await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'live tab');
  assert.equal(live.config.host, '127.0.0.1'); assert.equal(live.config.port, FTP_PORT); assert.equal(live.allowed, true);
  const src = await ok(await call(`/weddings/${wid}/live/sources`, { cookie: a, method: 'POST', data: { label: 'Camera 1', event_id: ev.id } }), 'camera login');
  assert.match(src.username, /^pk[a-z2-9]{8}$/); assert.match(src.password, /^[a-z2-9]{12}$/); assert.equal(src.event_id, ev.id);
  const src2 = await ok(await call(`/weddings/${wid}/live/sources`, { cookie: a, method: 'POST', data: {} }), 'second login');
  assert.notEqual(src2.username, src.username); assert.notEqual(src2.password, src.password);
  console.log('PASS unique camera logins per project and section');

  // Another studio cannot see or change them; the relay endpoints need the exact login.
  assert.equal((await call(`/weddings/${wid}/live`, { cookie: b })).status, 404);
  assert.equal((await call(`/live/sources/${src.id}`, { cookie: b, method: 'PATCH', data: { active: false } })).status, 404);
  assert.equal((await call(`/live/sources/${src.id}`, { cookie: b, method: 'DELETE' })).status, 404);
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src.username, 'wrongwrongwr'), origin: '' } })).status, 401);
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { origin: '' } })).status, 401);
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src.username, src.password), origin: '' } })).status, 200);
  assert.ok((await ftp(join(root, 'public/demo/wedding-guests.jpg'), src.username, 'wrongwrongwr')) !== true, 'FTP rejects a wrong password');
  console.log('PASS other studios and wrong passwords are refused');

  // FTP upload: the first two cloud attempts fail (503), the relay retries and the photo arrives with faces.
  const photo = join(tmp, 'IMG_0001.JPG'); copyFileSync(join(root, 'public/demo/wedding-guests.jpg'), photo);
  { const r = await ftp(photo, src.username, src.password); assert.equal(r, true, r + relayLog.join("").slice(-3000)); }
  const row = await waitFor(async () => (await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).recent.find((r) => r.status === 'uploaded'), 'FTP photo arrives', 90000);
  assert.equal(row.filename, 'IMG_0001.JPG'); assert.equal(row.via, 'ftp'); assert.ok(row.faces >= 3, `faces found: ${row.faces}`);
  assert.ok(uploadCalls >= 3, `retried after failures (${uploadCalls} calls)`);
  const photos = await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos');
  assert.equal(photos.length, 1); assert.equal(photos[0].event_id, ev.id); assert.equal(photos[0].face_count, row.faces);
  const full = await call(`/photos/${photos[0].id}/full`, { cookie: a }); assert.equal(full.status, 200); assert.match(full.headers.get('content-type'), /image\/jpeg/);
  console.log(`PASS FTP photo uploaded into the section with ${row.faces} faces after ${uploadCalls - 1} automatic retries`);

  // FTPS + duplicate: the same photo under another name is stored once.
  const again = join(tmp, 'IMG_0001_copy.JPG'); copyFileSync(photo, again);
  assert.equal(await ftp(again, src.username, src.password, { tls: true }), true, 'FTPS upload');
  await waitFor(async () => (await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).recent.find((r) => r.status === 'duplicate'), 'duplicate detected');
  assert.equal((await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos')).length, 1);
  console.log('PASS FTPS works and a duplicate photo is skipped');

  // RAW files are skipped with a message.
  const raw = join(tmp, 'IMG_0002.CR3'); writeFileSync(raw, Buffer.alloc(2048, 7));
  assert.equal(await ftp(raw, src.username, src.password), true);
  await waitFor(async () => (await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).recent.find((r) => r.status === 'skipped'), 'RAW skipped');
  console.log('PASS RAW files are skipped and reported');

  // Folder sync dedupe uses the same file hash; normal uploads keep their old behaviour (no dedupe).
  const hash = createHash('sha256').update(readFileSync(photo)).digest('hex');
  const thumbForm = (extra) => { const f = new FormData(); const buf = readFileSync(join(root, 'public/demo/wedding-guests.jpg'));
    f.append('full', new Blob([buf], { type: 'image/jpeg' }), 'full.jpg'); f.append('thumb', new Blob([readFileSync(join(root, 'public/demo/wedding-kiss.jpg'))], { type: 'image/jpeg' }), 'thumb.jpg');
    f.append('faces', '[]'); f.append('filename', 'sync.jpg'); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };
  const dupe = await call(`/weddings/${wid}/photos`, { cookie: a, method: 'POST', form: thumbForm({ live: 'folder', content_hash: hash }) });
  assert.equal(dupe.status, 200); assert.equal((await dupe.json()).duplicate, true);
  const fresh = await call(`/weddings/${wid}/photos`, { cookie: a, method: 'POST', form: thumbForm({ live: 'folder', content_hash: 'a'.repeat(64) }) });
  assert.equal(fresh.status, 201, 'new folder photo uploads');
  const plain = await call(`/weddings/${wid}/photos`, { cookie: a, method: 'POST', form: thumbForm({ content_hash: hash }) });
  assert.equal(plain.status, 201, 'ordinary upload is not deduplicated');
  live = await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed');
  assert.ok(live.recent.some((r) => r.via === 'folder' && r.status === 'duplicate') && live.recent.some((r) => r.via === 'folder' && r.status === 'uploaded'));
  assert.equal(live.recent.filter((r) => r.via !== 'ftp' && r.via !== 'folder').length, 0);
  console.log('PASS folder sync skips duplicates; ordinary uploads unchanged');

  // Turning a login off or making a new password stops the camera at once.
  await ok(await call(`/live/sources/${src.id}`, { cookie: a, method: 'PATCH', data: { active: false } }), 'turn off');
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src.username, src.password), origin: '' } })).status, 401);
  assert.ok((await ftp(photo, src.username, src.password)) !== true, 'FTP refuses a turned-off login');
  await ok(await call(`/live/sources/${src.id}`, { cookie: a, method: 'PATCH', data: { active: true } }), 'turn on');
  const regen = await ok(await call(`/live/sources/${src.id}`, { cookie: a, method: 'PATCH', data: { regenerate: true } }), 'new password');
  assert.notEqual(regen.password, src.password);
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src.username, src.password), origin: '' } })).status, 401);
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src.username, regen.password), origin: '' } })).status, 200);
  await ok(await call(`/live/sources/${src2.id}`, { cookie: a, method: 'DELETE' }), 'delete');
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src2.username, src2.password), origin: '' } })).status, 401);
  console.log('PASS turning off, new password and delete take effect immediately');

  // Photos the relay could not scan are queued for the dashboard to scan, and leave the queue once scanned.
  const pendingForm = thumbForm({ live: 'folder', content_hash: 'b'.repeat(64), faces_failed: '1' });
  const pend = await ok(await call(`/weddings/${wid}/photos`, { cookie: a, method: 'POST', form: pendingForm }), 'pending upload');
  assert.ok((await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).pending.includes(pend.id));
  await ok(await call(`/photos/${pend.id}/faces`, { cookie: a, method: 'POST', data: { faces: [] } }), 'scan');
  assert.ok(!(await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).pending.includes(pend.id));
  console.log('PASS unscanned photos are queued for face scanning');

  // Deleting the project removes its camera logins.
  await ok(await call(`/weddings/${wid}`, { cookie: a, method: 'DELETE' }), 'delete project');
  assert.equal((await call('/live/relay/login', { method: 'POST', headers: { ...basic(src.username, regen.password), origin: '' } })).status, 401);
  console.log('PASS deleting a project ends its camera logins');
  console.log('ALL LIVE UPLOAD CHECKS PASSED');
} finally { cleanup(); }
