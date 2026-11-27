// Real local A -> B build rollout, same Wrangler database and browser cookies.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { quotationDefaults } from '../src/app/quote-controls.js';
const base = process.env.TEST_BASE;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Run only on the disposable local release server');
const output = process.env.WORKER_OUTPUT || '.release-dist';
assert.equal(output, '.release-dist', 'Never rebuild a live draft or published deployment');
const hash = data => createHash('sha256').update(data).digest('hex');
const browser = await chromium.launch();
const owner = await browser.newContext(), host = await browser.newContext();
const pages = [];
const request = async (context, path, method = 'GET', data) => {
  const response = await context.request.fetch(base + '/api' + path, { method, data, headers: { Origin: base } });
  assert(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
  assert.match(response.headers()['cache-control'], /no-store/);
  return response.json();
};
const pageFor = async (context, route, width = 1280) => {
  const page = await context.newPage(); pages.push(page);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(base + route); return page;
};
const activate = async page => { await page.bringToFront(); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); };
const original = await readFile(new URL('../public/demo/wedding-joke.jpg', import.meta.url));
const thumb = await readFile(new URL('../public/demo/t/wedding-joke.jpg', import.meta.url));
const folder = await mkdtemp(join(process.env.HOME, 'pending-import-'));
let finishUpload;
const gate = new Promise(resolve => { finishUpload = resolve; });
try {
  const email = `existing-${Date.now()}@example.test`, password = 'Existing-test-only-42!';
  await request(owner, '/signup', 'POST', { role: 'photographer', studio: 'Established Studio', name: 'Existing owner', email, password });
  const project = await request(owner, '/weddings', 'POST', { couple: 'Already uploaded project', package_amount: 75000 });
  await request(owner, `/weddings/${project.id}`, 'PATCH', { gallery_on: true });
  const uploaded = await owner.request.post(base + `/api/weddings/${project.id}/imports`, { headers: { Origin: base }, multipart: { full: { name: 'existing-original.jpg', mimeType: 'image/jpeg', buffer: original }, thumb: { name: 'thumb.jpg', mimeType: 'image/jpeg', buffer: thumb }, filename: 'existing-original.jpg', folder_path: 'Existing/Day 1' } });
  assert.equal(uploaded.status(), 201); const photo = await uploaded.json();
  const before = await request(owner, `/weddings/${project.id}`);
  await request(host, '/invite/' + before.wedding.invite_token, 'POST', { name: 'Existing host', email: `host-${Date.now()}@example.test`, password });
  await request(host, `/picks/${photo.id}`, 'POST', { picked: true });
  const galleryPath = '/gallery/' + before.wedding.gallery_token;
  const galleryBefore = await request(host, galleryPath);
  const ownerBefore = await request(owner, '/me'), hostBefore = await request(host, '/me');
  const cookieBefore = (await owner.cookies()).find(c => c.name === 'sid'); assert(cookieBefore);
  const hostCookieBefore = (await host.cookies()).find(c => c.name === 'sid'); assert(hostCookieBefore);
  const quote = quotationDefaults({ name: 'Established Studio' }); quote.client = 'Saved client';
  const savedQuote = await request(owner, '/quotations', 'POST', quote);
  const idle = await pageFor(owner, '/studio/my-studio');
  await idle.getByRole('heading', { name: 'My Studio', exact: true }).waitFor();
  const editing = await pageFor(owner, `/studio/quotations/${savedQuote.id}`);
  await editing.locator('[name=client]').fill('Do not lose my unsaved work');
  const importing = await pageFor(owner, '/studio/imports');
  await importing.locator('[data-project]').selectOption(String(project.id));
  await importing.getByRole('button', { name: 'Folder export' }).click();
  await writeFile(join(folder, 'pending.jpg'), original);
  await importing.locator('[data-files]').setInputFiles(folder);
  await importing.getByRole('button', { name: 'Review import' }).click();
  let uploadStarted;
  const started = new Promise(resolve => { uploadStarted = resolve; });
  await importing.route(`**/api/weddings/${project.id}/imports`, async route => { uploadStarted(); await gate; await route.continue(); });
  await importing.getByRole('button', { name: 'Start import' }).click();
  await started;
  const viewer = await pageFor(host, '/p/' + before.wedding.gallery_token);
  const mobile = await pageFor(owner, '/studio/my-studio', 390);
  await mobile.getByRole('heading', { name: 'My Studio', exact: true }).waitFor();
  const releaseA = await idle.locator('html').getAttribute('data-release'); assert.match(releaseA, /^[a-f0-9]{32}$/);
  const htmlA = await readFile(output + '/index.html', 'utf8');
  const assetsA = [...htmlA.matchAll(/(?:src|href)="(\/assets\/[^" ]+\.(?:js|css))"/g)].map(match => match[1]);
  assert(assetsA.length >= 2);
  // Deploy B's actual JS, CSS, HTML and Worker while the original sessions stay open.
  await promisify(execFile)(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output], { env: { ...process.env, PIKSNIC_RELEASE_TAG: 'existing-user-B-' + Date.now() }, timeout: 60000 });
  const manifest = JSON.parse(await readFile(output + '/release-assets.json', 'utf8'));
  const releaseB = manifest.release; assert.notEqual(releaseA, releaseB);
  let ready = false;
  for (let n = 0; n < 150; n++) {
    try { const response = await owner.request.get(base + '/api/version'); if (response.ok() && (await response.json()).release === releaseB) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert(ready, 'Wrangler must serve the new real Worker release');
  for (const asset of assetsA) {
    const response = await owner.request.get(base + asset);
    assert.equal(response.status(), 200, 'Previous hashed asset retained: ' + asset);
    assert.match(response.headers()['cache-control'], /immutable/);
    assert(!response.headers()['content-type'].includes('text/html'));
  }
  const missing = await owner.request.get(base + '/assets/nonexistent-old.js'); assert.equal(missing.status(), 404);
  for (const page of [idle, viewer, mobile]) {
    await activate(page);
    await page.waitForFunction(id => document.documentElement.dataset.release === id, releaseB, { timeout: 20000 });
    assert(!new URL(page.url()).pathname.startsWith('/login'));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.equal(await idle.locator('meta[name=piksnic-release]').getAttribute('content'), releaseB);
  await activate(editing); await editing.locator('[data-app-update]').waitFor();
  await editing.waitForTimeout(2200);
  assert.equal(await editing.locator('html').getAttribute('data-release'), releaseA);
  assert.equal(await editing.locator('[name=client]').inputValue(), 'Do not lose my unsaved work');
  await activate(importing); await importing.locator('[data-app-update]').waitFor();
  await importing.waitForTimeout(2200);
  assert.equal(await importing.locator('html').getAttribute('data-release'), releaseA, 'An in-flight upload must block refresh');
  finishUpload();
  await importing.waitForFunction(id => document.documentElement.dataset.release === id, releaseB, { timeout: 20000 });
  await activate(editing);
  await editing.locator('[data-save]').click();
  await editing.waitForFunction(id => document.documentElement.dataset.release === id, releaseB, { timeout: 20000 });
  assert.equal(await editing.locator('[name=client]').inputValue(), 'Do not lose my unsaved work');
  assert.equal((await request(owner, '/me')).user.id, ownerBefore.user.id);
  assert.equal((await request(host, '/me')).user.id, hostBefore.user.id);
  assert.equal((await owner.cookies()).find(c => c.name === 'sid').value, cookieBefore.value);
  assert.equal((await host.cookies()).find(c => c.name === 'sid').value, hostCookieBefore.value);
  const after = await request(owner, `/weddings/${project.id}`);
  assert.equal(after.wedding.couple, before.wedding.couple);
  assert.equal(after.wedding.package_amount, 75000);
  assert(after.photos.some(p => p.id === photo.id && p.folder_path === 'Existing/Day 1' && p.picked));
  assert.equal(after.photos.length, before.photos.length + 1, 'The in-flight import completes exactly once');
  const galleryAfter = await request(host, galleryPath);
  assert.deepEqual(galleryAfter.picks, galleryBefore.picks, 'Existing client selections survive');
  assert.equal(galleryAfter.client, galleryBefore.client, 'Existing gallery permissions survive');
  for (const context of [owner, host]) {
    const response = await context.request.get(base + `/api/photos/${photo.id}/full?download=1`);
    assert.equal(response.status(), 200); assert.match(response.headers()['cache-control'], /no-store/);
    assert.equal(hash(await response.body()), hash(original));
  }
  // A failed /me during reconnect must not masquerade as a signed-out user.
  await idle.route('**/api/me', route => route.abort());
  await idle.reload(); await idle.getByRole('heading', { name: 'Reconnecting…' }).waitFor();
  assert.equal(new URL(idle.url()).pathname, '/studio/my-studio');
  assert.equal((await owner.cookies()).find(c => c.name === 'sid').value, cookieBefore.value);
  await idle.unroute('**/api/me'); await idle.getByRole('button', { name: 'Try again' }).click();
  await idle.getByRole('heading', { name: 'My Studio', exact: true }).waitFor();
  const screenshotDir = join(process.env.HOME, '.cache/e2e/existing-updates'); await mkdir(screenshotDir, { recursive: true });
  for (const [label, page] of [['desktop', idle], ['phone', mobile]]) await page.screenshot({ path: join(screenshotDir, label + '.png'), fullPage: true });
  console.log('PASS existing account A-to-B actual rollout: automatic open-tab refresh, same owner/host cookies, saved data and selections, identical original bytes, upload finishes once, unsaved quotation waits and saves, retained old assets, offline session retry; desktop/phone');
} finally {
  finishUpload(); await browser.close(); await rm(folder, { recursive: true, force: true });
}
