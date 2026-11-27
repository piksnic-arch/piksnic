import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '/opt/mind-playwright/node_modules/playwright/index.mjs';
const base = process.env.TEST_BASE;
assert(base && process.env.CAMERA_FIXTURE, 'Set local TEST_BASE and CAMERA_FIXTURE (Y4M face video).');
const root = new URL('../', import.meta.url);
const face = await readFile(new URL('public/demo/wedding-joke.jpg', root));
const browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + process.env.CAMERA_FIXTURE] });
const api = async (context, path, data, method = data ? 'POST' : 'GET') => {
  const r = await context.request.fetch(base + '/api' + path, { method, data, headers: { Origin: base } });
  assert(r.ok(), `${path}: ${r.status()} ${await r.text()}`); return r.json();
};
const signup = async (context, role, suffix) => api(context, '/signup', { role, gallery: role !== 'photographer', name: 'Camera Test', studio: 'Camera Test', email: `camera-${Date.now()}-${suffix}@test.local`, password: 'Local-test-only-42!' });
const context = await browser.newContext({ permissions: ['camera'] });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await context.route('https://accounts.google.com/**', r => r.abort());
const start = async p => { await p.locator('[name=consent]').check(); await p.getByRole('button', { name: 'Take a selfie', exact: true }).click(); };
try {
  await signup(context, 'photographer', 'owner');
  const project = await api(context, '/weddings', { couple: 'Camera matching test' });
  const other = await api(context, '/weddings', { couple: 'Other private event' });
  await api(context, `/weddings/${project.id}`, { gallery_on: true }, 'PATCH');
  await page.goto(base + `/studio/weddings/${project.id}/photos`);
  await page.locator('.upl').setInputFiles({ name: 'real-face.jpg', mimeType: 'image/jpeg', buffer: face });
  await page.waitForFunction(() => document.querySelectorAll('#grid .ph').length === 1, null, { timeout: 90000 });
  let detail = await api(context, `/weddings/${project.id}`);
  const photo = detail.photos[0]; assert(photo.face_count > 0, 'Real uploaded photo has no detected faces');
  // Deliberately clear the index and prove the recovery button rebuilds real face data.
  await api(context, `/photos/${photo.id}/faces`, { faces: [] });
  await page.reload(); await page.locator('[data-scan-faces]').click();
  await page.waitForFunction(() => document.querySelector('#grid .ph-info')?.textContent.startsWith('2 faces'), null, { timeout: 90000 });
  detail = await api(context, `/weddings/${project.id}`); assert(detail.photos[0].face_count > 0);
  const usage = await api(context, '/storage'); assert.equal(usage.uploads_used, 1, 'Re-index consumed an upload credit');
  await page.goto(base + `/studio/weddings/${other.id}/photos`);
  await page.locator('.upl').setInputFiles({ name: 'other-event.jpg', mimeType: 'image/jpeg', buffer: face });
  await page.waitForFunction(() => document.querySelectorAll('#grid .ph').length === 1, null, { timeout: 90000 });
  const links = (await api(context, `/weddings/${project.id}/access`)).links;
  const key = links.find(l => l.role === 'guest');
  const guest = await browser.newContext({ permissions: ['camera'], viewport: { width: 390, height: 844 } });
  await guest.route('https://accounts.google.com/**', r => r.abort());
  await signup(guest, 'guest', 'guest'); await api(guest, '/enter', { role: 'guest', key: key.key });
  const g = await guest.newPage(); g.on('pageerror', e => errors.push(e.message));
  await g.goto(base + `/p/${detail.wedding.gallery_token}`);
  await g.getByRole('link', { name: 'Find your photos with a selfie' }).click();
  await start(g);
  try { await g.locator('[data-snap]:enabled').waitFor({ timeout: 20000 }); }
  catch (ex) { throw new Error('Camera startup failed: ' + JSON.stringify(await g.evaluate(() => ({ message: document.querySelector('.cam-msg')?.textContent, video: (() => { const v = document.querySelector('video'); return v && { ready: v.readyState, width: v.videoWidth, paused: v.paused, tracks: v.srcObject?.getTracks().map(t => ({ kind: t.kind, state: t.readyState })) }; })(), secure: isSecureContext, cameraAllowed: (document.permissionsPolicy || document.featurePolicy)?.allowsFeature('camera') }))), { cause: ex }); }
  assert(await g.locator('video').evaluate(v => v.videoWidth > 0 && v.readyState >= 2));
  await g.locator('[data-snap]').click();
  await g.getByRole('heading', { name: 'We found 1 photo of you', exact: true }).waitFor({ timeout: 90000 });
  let found = await api(guest, `/g/${detail.wedding.guest_code}/me`);
  assert.deepEqual(found.photos.map(p => p.id), [photo.id]); assert.equal(found.people, 1);
  console.log('PASS real photo upload + re-index without credits; gallery link → actual camera frame → real descriptor → matching only this project (390px).');
  // Exercise result controls, not just result visibility.
  await g.locator('[data-open]').first().click(); await g.locator('[data-lb=next]').click(); await g.locator('[data-lb=prev]').click(); await g.locator('[data-lb=close]').click();
  const download = g.waitForEvent('download'); await g.locator('[data-all]').click(); assert((await download).suggestedFilename());
  assert.match(await g.getByRole('link', { name: 'Share with family' }).getAttribute('href'), /^https:\/\/wa.me\//);
  await g.locator('[data-add]').click(); await g.locator('[data-back]').click();
  await g.getByRole('heading', { name: 'We found 1 photo of you', exact: true }).waitFor();
  await g.locator('[data-add]').click(); await g.locator('input[type=file]').setInputFiles({ name: 'family.jpg', mimeType: 'image/jpeg', buffer: face });
  await g.getByText('Showing photos of 2 people.', { exact: false }).waitFor({ timeout: 90000 });
  await g.locator('[data-reset]').click(); await start(g);
  const blank = await g.evaluate(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 200; return c.toDataURL('image/png').split(',')[1]; });
  await g.locator('input[type=file]').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') });
  await g.getByText(/We couldn't see a face clearly/).waitFor({ timeout: 90000 });
  await g.locator('input[type=file]').setInputFiles({ name: 'portrait.jpg', mimeType: 'image/jpeg', buffer: face });
  await g.getByRole('heading', { name: 'We found 1 photo of you', exact: true }).waitFor({ timeout: 90000 });
  found = await api(guest, `/g/${detail.wedding.guest_code}/me`); assert.equal(found.people, 1, 'New selfie did not replace old family search');
  g.once('dialog', d => d.accept()); await g.locator('[data-forget]').click(); await g.getByRole('heading', { name: 'Find your photos', exact: true }).waitFor();
  const gone = await guest.request.get(base + `/api/g/${detail.wedding.guest_code}/me`); assert.equal(gone.status(), 404);
  console.log('PASS lightbox next/previous/close, download all, family share URL, family back/add, no-face retry, replace selfie and delete face data.');
  // Real permission rejection, then browser retry; no fake descriptors anywhere.
  await g.addInitScript(() => { window.__getCamera = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Denied', 'NotAllowedError')); });
  await g.reload(); await start(g); await g.getByText(/Camera access was denied/).waitFor(); assert(await g.locator('[data-snap]').isDisabled());
  await g.evaluate(() => { navigator.mediaDevices.getUserMedia = window.__getCamera; }); await g.locator('[data-camera]').click(); await g.locator('[data-snap]:enabled').waitFor();
  await g.evaluate(() => { window.__tracks = document.querySelector('video').srcObject.getTracks(); });
  await g.locator('[data-back]').click(); assert(await g.evaluate(() => window.__tracks.every(t => t.readyState === 'ended')));
  await g.setViewportSize({ width: 1280, height: 850 }); await start(g); await g.locator('[data-snap]:enabled').waitFor();
  await g.evaluate(() => { window.__tracks = document.querySelector('video').srcObject.getTracks(); history.pushState({}, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await g.getByRole('link', { name: 'START FOR FREE', exact: true }).waitFor(); assert(await g.evaluate(() => window.__tracks.every(t => t.readyState === 'ended')));
  console.log('PASS camera permission error, retry, disabled capture before readiness, back and route navigation stop tracks; desktop (1280px).');
  // Ensure the new indexing endpoint cannot be used by guests.
  const denied = await guest.request.post(base + `/api/photos/${photo.id}/faces`, { headers: { Origin: base }, data: { faces: [] } }); assert.equal(denied.status(), 403);
  // Deterministic no-match behavior and invalid input exercise the real server comparator.
  const noMatch = await api(guest, `/g/${detail.wedding.guest_code}/search`, { descriptor: Buffer.from(new Float32Array(128).fill(10).buffer).toString('base64'), consent: true, replace: true }); assert.equal(noMatch.photos.length, 0);
  assert.equal((await guest.request.post(base + `/api/g/${detail.wedding.guest_code}/search`, { headers: { Origin: base }, data: { descriptor: 'invalid', consent: true } })).status(), 400);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('PASS guest cannot re-index, no-match search and invalid descriptor rejected. Real-face capture uses a prerecorded browser test camera, not a physical phone.');
  await guest.close();
} finally { await browser.close(); }
