// piksnic Camera (camera-app/, the laptop app) end to end: a camera uploads over FTP to the app, the app sends the
// photo with the camera login, retries when piksnic fails, skips duplicates, keeps photos while offline, and the
// client's open gallery shows the new photo without a reload.
// Needs a local copy of the app with a test bucket (or none), e.g. wrangler dev --port 8791 --var DEV_PLAN_TOOLS:1
// Run: go build -o /tmp/pkcam ./camera-app && BASE=http://127.0.0.1:8791 CAMERA_APP=/tmp/pkcam node tests/camera-app.mjs
// (needs curl with FTP; the gallery check needs PLAYWRIGHT_BROWSERS_PATH as for the other browser tests)
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:8791';
const APP = process.env.CAMERA_APP || '/tmp/pkcam';
const FTP_PORT = +(process.env.FTP_PORT || 2131);
const root = new URL('..', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'pk-cam-'));
const tag = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { cookie = '', method = 'GET', data, headers = {} } = {}) {
  const h = { cookie, origin: BASE, ...headers };
  let body;
  if (data !== undefined) { h['content-type'] = 'application/json'; body = JSON.stringify(data); }
  return fetch(BASE + '/api' + path, { method, headers: h, body });
}
const ok = async (r, label) => { const t = await r.text(); assert.ok(r.status < 300, `${label}: HTTP ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
async function signup() {
  const r = await call('/signup', { method: 'POST', data: { role: 'photographer', name: 'Cam Owner', studio: 'Cam Studio', email: `cam-${tag}@example.test`, password: 'correct horse battery' } });
  assert.equal(r.status, 201, 'signup');
  return r.headers.get('set-cookie').split(';')[0];
}

// A proxy in front of piksnic: fails the first two uploads (retries) and can go "offline".
let failUploads = 2, uploadCalls = 0, offline = false;
const proxy = createServer(async (req, res) => {
  if (offline) { req.socket.destroy(); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  if (req.url === '/api/live/relay/upload') { uploadCalls++; if (failUploads > 0) { failUploads--; res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{"error":"Temporarily unavailable"}'); } }
  const r = await fetch(BASE + req.url, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k))), body: chunks.length ? Buffer.concat(chunks) : undefined });
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(0, '127.0.0.1');
await new Promise((r) => proxy.once('listening', r));

const spool = join(tmp, 'spool'), appLog = [];
const app = spawn(APP, ['-site', `http://127.0.0.1:${proxy.address().port}`, '-port', String(FTP_PORT), '-dir', spool, '-pasv-min', '30300', '-pasv-max', '30320', '-no-pause']);
app.stdout.on('data', (d) => appLog.push(String(d))); app.stderr.on('data', (d) => appLog.push(String(d)));
let browser;
process.on('exit', () => { app.kill(); proxy.close(); });
for (let i = 0; i < 40 && !appLog.join('').includes('Port:'); i++) await sleep(250);
assert.match(appLog.join(''), new RegExp(`Port:\\s+${FTP_PORT}`), 'app starts and shows the port: ' + appLog.join(''));
assert.match(appLog.join(''), /Server \/ Host:\s+\d+\.\d+\.\d+\.\d+/, 'app shows the laptop address');
console.log('PASS app starts and shows the address and port to type into the camera');

const ftp = (file, user, pass, name) => new Promise((res) => execFile('curl',
  ['-sS', '--max-time', '30', '-T', file, `ftp://127.0.0.1:${FTP_PORT}/DCIM/100CANON/${name || ''}`, '--user', `${user}:${pass}`, '--ftp-create-dirs'],
  (err, _o, stderr) => res(err ? String(stderr || err.message) : true)));
const waitFor = async (fn, label, ms = 60000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${label}\n${appLog.join('').slice(-2500)}`); await sleep(500); }
};

try {
  const a = await signup();
  const w = await ok(await call('/weddings', { cookie: a, method: 'POST', data: { couple: `Cam ${tag}`, city: 'Pune', start_date: '2026-12-10', end_date: '2026-12-11' } }), 'project');
  const wid = w.id;
  const live = await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'live tab');
  assert.equal(live.allowed, true, 'live upload allowed on the test plan');
  const src = await ok(await call(`/weddings/${wid}/live/sources`, { cookie: a, method: 'POST', data: { label: 'Camera 1' } }), 'camera login');

  // Wrong password: the app refuses the camera.
  const photo = join(tmp, 'IMG_0001.JPG'); copyFileSync(join(root, 'public/demo/wedding-guests.jpg'), photo);
  assert.notEqual(await ftp(photo, src.username, 'wrongwrongwr'), true, 'wrong password refused');
  console.log('PASS wrong camera password refused');

  // Client gallery open in a browser (as the studio: preview), before the photo exists.
  const g = await ok(await call(`/weddings/${wid}`, { cookie: a }), 'project detail');
  const token = g.gallery_token || g.wedding?.gallery_token;
  assert.ok(token, 'gallery token');
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const [name, value] = a.split('=');
  await ctx.addCookies([{ name, value, url: BASE }]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/p/${token}`);
  await page.waitForSelector('.gal-grid, .gal-empty, main', { timeout: 20000 });
  const before = await page.locator('.gal-ph').count();

  // Camera → app → piksnic, with two failed attempts first.
  const t0 = Date.now();
  { const r = await ftp(photo, src.username, src.password); assert.equal(r, true, String(r) + appLog.join('').slice(-2000)); }
  const row = await waitFor(async () => (await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).recent.find((r) => r.status === 'uploaded'), 'photo arrives', 90000);
  assert.equal(row.filename, 'IMG_0001.JPG'); assert.equal(row.via, 'ftp');
  assert.ok(uploadCalls >= 3, `retried after failures (${uploadCalls} calls)`);
  const photos = await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos');
  assert.equal(photos.length, 1);
  assert.ok(photos[0].faces_pending, 'faces are scanned later by the dashboard');
  const full = await call(`/photos/${photos[0].id}/full`, { cookie: a }); assert.equal(full.status, 200); assert.match(full.headers.get('content-type'), /image\/jpeg/);
  console.log(`PASS camera photo in piksnic after ${uploadCalls - 1} automatic retries (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  // The open gallery shows it without a reload.
  await page.waitForFunction((n) => document.querySelectorAll('.gal-ph').length > n, before, { timeout: 20000 });
  console.log(`PASS open client gallery showed the new photo by itself (${((Date.now() - t0) / 1000).toFixed(1)} s after the shot)`);

  // Duplicate under another name: stored once.
  const again = join(tmp, 'IMG_0001_copy.JPG'); copyFileSync(photo, again);
  assert.equal(await ftp(again, src.username, src.password), true);
  await waitFor(async () => (await ok(await call(`/weddings/${wid}/live`, { cookie: a }), 'feed')).recent.find((r) => r.status === 'duplicate'), 'duplicate');
  assert.equal((await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos')).length, 1);
  console.log('PASS duplicate skipped');

  // Internet drops: the camera still delivers to the laptop; the photo goes up when it is back.
  offline = true;
  const p2 = join(tmp, 'IMG_0002.JPG'); copyFileSync(join(root, 'public/demo/wedding-kiss.jpg'), p2);
  assert.equal(await ftp(p2, src.username, src.password), true, 'camera can send while the laptop is offline');
  await sleep(4000);
  assert.equal((await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos')).length, 1);
  offline = false;
  await waitFor(async () => (await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos')).length === 2, 'offline photo sent later', 120000);
  console.log('PASS photo taken while offline waited on the laptop and went up when back online');

  // A normal shot (internet fine): how fast it is in piksnic and on the open gallery.
  const p3 = join(tmp, 'IMG_0003.JPG'); copyFileSync(join(root, 'public/demo/wedding-henna.jpg'), p3);
  const n0 = await page.locator('.gal-ph').count(), t1 = Date.now();
  assert.equal(await ftp(p3, src.username, src.password), true);
  await waitFor(async () => (await ok(await call(`/weddings/${wid}/photos`, { cookie: a }), 'photos')).length === 3, 'normal shot');
  const inPiksnic = (Date.now() - t1) / 1000;
  await page.waitForFunction((n) => document.querySelectorAll('.gal-ph').length > n, n0, { timeout: 20000 });
  console.log(`PASS normal shot: in piksnic after ${inPiksnic.toFixed(1)} s, on the open gallery after ${((Date.now() - t1) / 1000).toFixed(1)} s`);

  // Turned-off login: refused.
  await ok(await call(`/live/sources/${src.id}`, { cookie: a, method: 'PATCH', data: { active: false } }), 'turn off');
  assert.notEqual(await ftp(photo, src.username, src.password, 'IMG_9.JPG'), true, 'turned-off login refused');
  console.log('PASS turned-off camera login refused');

  // Nothing left waiting on the laptop.
  const left = existsSync(join(spool, src.username)) ? readdirSync(join(spool, src.username), { recursive: true }).filter((f) => /\.jpe?g$/i.test(f)) : [];
  assert.deepEqual(left, [], 'sent photos are removed from the laptop queue\n' + appLog.join('').slice(-1500));
  console.log('PASS laptop queue empty after delivery');
} finally {
  await browser?.close();
}
process.exit(0);
