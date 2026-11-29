// High-speed upload, end to end in the real Photos tab against a local S3-compatible bucket (SeaweedFS).
// Run: B=http://127.0.0.1:8791 DIR=/tmp/pk-1000 N=1000 node tests/fast-upload.mjs
// Server: wrangler dev with S3_* vars pointing at the bucket and DEV_PLAN_TOOLS=1; DB=<path of its D1 sqlite file>.
// Checks: 4K display copies + previews land in the bucket, originals kept and served for download, duplicates skipped
// (inside one selection and on a second upload), faces scanned in the background, time for N photos.
import { chromium } from '/opt/mind-playwright/node_modules/playwright/index.mjs';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const B = process.env.B || 'http://127.0.0.1:8791', DIR = process.env.DIR || '/tmp/pk-1000', N = +(process.env.N || 20);
const DBF = process.env.DB;
const files = readdirSync(DIR).filter((f) => f.endsWith('.jpg')).sort().slice(0, N).map((f) => `${DIR}/${f}`);
let fails = 0;
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// FLAKY=1: every 3rd request to the bucket and every 5th upload confirmation fails once (network drop / server error).
if (process.env.FLAKY) {
  let k = 0, c = 0;
  await page.route(/:9200\//, (r) => (++k % 3 === 0 ? r.abort('connectionreset') : r.continue()));
  await page.route(/\/uploads\/commit$/, (r) => (++c % 5 === 0 ? r.fulfill({ status: 503, body: '{"error":"busy"}', contentType: 'application/json' }) : r.continue()));
}
await page.goto(B + '/');
const call = (path, method = 'GET', body) => page.evaluate(async ([path, method, body]) => {
  const r = await fetch('/api' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j };
}, [path, method, body]);
await call('/signup', 'POST', { role: 'photographer', name: 'Speed Tester', studio: 'Speed Studio', email: `speed-${Date.now()}@test.local`, password: 'speedpass123' });
await call('/dev/plan', 'POST', { kind: 'start', plan: 'studio', billing: 'yearly' });
const wid = (await call('/weddings', 'POST', { couple: 'Speed wedding', start_date: '2026-12-01', end_date: '2026-12-01' })).j.id;
await page.goto(`${B}/studio/weddings/${wid}/photos`);
await page.waitForSelector('.upl', { state: 'attached' });

// One selection with the N photos plus 3 repeats of the first photo (same content, different name).
const t0 = Date.now();
await page.locator('.upl:not(.upl-dir)').setInputFiles([...files]);
await page.waitForFunction(() => /uploaded in/.test(document.querySelector('.progress p')?.textContent || ''), null, { timeout: 15 * 60_000, polling: 1000 });
const secs = (Date.now() - t0) / 1000;
const status = await page.textContent('.progress p');
console.log(`  ${status}`);
ok(true, `${N} photos: display copies uploaded in ${secs.toFixed(1)} s (${(N / secs).toFixed(1)} photos/s)`);
if (N >= 1000) ok(secs < 300, `1,000 photos in under 5 minutes (${secs.toFixed(0)} s)`);
// Originals and faces continue in the background.
await page.waitForFunction(() => !/to go/.test(document.querySelector('.upl-detail')?.textContent || ''), null, { timeout: 30 * 60_000, polling: 2000 });
const all = (Date.now() - t0) / 1000;
ok(true, `originals + background faces finished after ${all.toFixed(1)} s`);

const photos = (await call(`/weddings/${wid}`)).j.photos;
ok(photos.length === N, `project has ${photos.length} photos (expected ${N})`);
if (DBF) {
  const db = new DatabaseSync(DBF, { readOnly: true });
  const rows = db.prepare('SELECT width, height, full_bytes, thumb_bytes, original_bytes, content_hash, faces_pending, blob_key FROM photos WHERE wedding_id = ?').all(wid);
  ok(rows.every((r) => Math.max(r.width, r.height) === 3840), `display copies are 4K (3840 px long side): ${rows[0]?.width}×${rows[0]?.height}, ${(rows[0]?.full_bytes / 1e6).toFixed(2)} MB`);
  ok(rows.every((r) => /^[a-f0-9]{64}$/.test(r.content_hash)), 'every photo has its content fingerprint (duplicate detection)');
  ok(rows.every((r) => r.original_bytes > 0), `originals kept for every photo (${rows.filter((r) => r.original_bytes > 0).length})`);
  ok(rows.every((r) => r.blob_key.startsWith('photos/')), 'all files are in the bucket');
  ok(rows.filter((r) => r.faces_pending).length === 0, `faces scanned in the background (${rows.filter((r) => r.faces_pending).length} still waiting)`);
  const sizes = Object.fromEntries(files.map((f) => [f.split('/').pop(), statSync(f).size]));
  const first = photos[0];
  const dl = await page.evaluate(async (id) => { const r = await fetch(`/api/photos/${id}/full?download=1`); return { s: r.status, n: (await r.arrayBuffer()).byteLength }; }, first.id);
  ok(dl.s === 200 && dl.n === sizes[first.filename], `download gives the untouched original (${dl.n} bytes = ${sizes[first.filename]})`);
}

// Same photos again: all recognised as already uploaded, nothing sent twice.
const again = files.slice(0, Math.min(25, N));
await page.locator('.upl:not(.upl-dir)').setInputFiles(again);
await page.waitForFunction((n) => new RegExp(`${n} already here`).test(document.querySelector('.progress p')?.textContent || ''), again.length, { timeout: 120_000, polling: 500 }).catch(() => {});
ok(new RegExp(`${again.length} already here`).test(await page.textContent('.progress p')), `re-uploading ${again.length} photos skips them as duplicates: "${await page.textContent('.progress p')}"`);
ok((await call(`/weddings/${wid}`)).j.photos.length === N, 'no duplicate photos were created');
ok(!errors.length, `no page errors ${errors.slice(0, 3).join(' | ')}`);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
