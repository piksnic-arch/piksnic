// End-to-end import test. Needs a draft with cloud storage (videos) and fixtures from IMPORT_FIXTURES.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
const base = process.env.TEST_BASE, fx = process.env.IMPORT_FIXTURES;
assert(base && fx, 'Set TEST_BASE and IMPORT_FIXTURES.');
const sha = b => createHash('sha256').update(b).digest('hex');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN } : {}) });
const context = await browser.newContext(); const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
const api = async (path, data) => { const r = await context.request.fetch(base + '/api' + path, { method: data ? 'POST' : 'GET', data, headers: { Origin: base } }); assert(r.ok(), `${path} ${r.status()} ${await r.text()}`); return r.json(); };
const progress = () => page.locator('[data-progress]').innerText();
const waitIdle = () => page.locator('[data-start]').waitFor({ state: 'visible', timeout: 120000 });
try {
  await api('/signup', { role: 'photographer', name: 'Import Test', studio: 'Import Test', email: `import-${Date.now()}@test.local`, password: 'Local-test-only-42!' });
  const project = await api('/weddings', { couple: 'Migration test' });
  await page.goto(base + '/studio/imports'); await page.locator('[data-start]').waitFor();
  await page.locator('[data-start]').click(); assert.match(await page.locator('[data-error]').innerText(), /Choose files or paste/);

  // 1. Individual files of every type, with junk and RAW skipped.
  const photos = ['jpg','png','webp','gif','bmp','tif','avif','heic'].map(e => `${fx}/photo.${e}`);
  await page.locator('[data-pick]').setInputFiles([...photos, `${fx}/clip.mp4`, `${fx}/clip.webm`, `${fx}/clip.mov`, `${fx}/notes.txt`, `${fx}/IMG_1.CR2`]);
  assert.match(await page.locator('[data-picked]').innerText(), /13 items ready/);
  await page.locator('[data-start]').click(); await waitIdle();
  assert.match(await progress(), /^13 \/ 13 · 11 imported · 0 already there · 2 skipped · 0 failed/, await page.locator('[data-queue]').innerText());
  console.log('PASS files:', await progress());

  // 2. ZIP export with folders and a video inside, 3. a folder, in one run.
  await page.locator('[data-pick]').setInputFiles(`${fx}/export.zip`);
  await page.locator('[data-files]').setInputFiles(`${fx}/folder`);
  await page.locator('[data-start]').click(); await waitIdle();
  const q = await page.locator('[data-queue]').innerText();
  assert.match(q, /export\.zip\s+Imported ZIP \(4 files\)/); assert.match(q, /Export\/Sangeet\/dance\.mp4\s+Imported video/); assert.match(q, /folder\/Reception\/Stage\/st\.webp\s+Imported photo/);
  assert.match(await progress(), /0 failed/);
  console.log('PASS ZIP + folder:', await progress());

  // 4. Links. The provider fetch is the server's (unit-tested); here the browser flow runs end to end with a
  // stubbed provider response: one direct file, one gallery page that lists two downloads, one failing then retried.
  const jpg = await readFile(`${fx}/photo.jpg`), png = await readFile(`${fx}/photo.png`);
  let flaky = 0;
  await page.route('**/api/imports/source', async route => {
    const { url } = JSON.parse(route.request().postData());
    if (url.endsWith('/gallery')) return route.fulfill({ json: { entries: [{ url: 'https://s.pixieset.com/d/a.png' }, { url: 'https://s.pixieset.com/d/b.jpg' }] } });
    if (url.endsWith('/flaky.jpg') && !flaky++) return route.fulfill({ status: 400, json: { error: 'Download unavailable.' } });
    const isPng = url.endsWith('.png');
    return route.fulfill({ body: isPng ? png : jpg, headers: { 'content-type': isPng ? 'image/png' : 'image/jpeg', 'x-import-filename': encodeURIComponent(url.split('/').pop().replace('view', 'drive.jpg')) } });
  });
  await page.locator('[data-urls]').fill('Linked/Drive | https://drive.google.com/file/d/abc/view\nhttps://s.pixieset.com/gallery\nhttps://www.dropbox.com/s/x/flaky.jpg');
  await page.locator('[data-start]').click(); await waitIdle();
  assert.match(await progress(), /1 failed/); assert.equal(await page.locator('[data-start]').textContent(), 'Retry / continue');
  await page.locator('[data-start]').click(); await waitIdle();
  assert.match(await progress(), /0 failed/); assert.match(await page.locator('[data-queue]').innerText(), /Imported gallery \(2 downloads\)/);
  await page.unroute('**/api/imports/source');
  // Real server rejection of an unsupported host is shown as a failure.
  await page.locator('[data-urls]').fill('https://evil.example/photo.jpg'); await page.locator('[data-start]').click(); await waitIdle();
  assert.match(await page.locator('[data-queue]').innerText(), /evil\.example[\s\S]*Use a public Google Drive/);
  console.log('PASS links:', await progress());

  // 5. Re-importing the same ZIP is detected as already imported.
  await page.reload(); await page.locator('[data-pick]').setInputFiles(`${fx}/export.zip`); await page.locator('[data-start]').click(); await waitIdle();
  assert.match(await progress(), /3 already there/);

  // 6. Saved data: originals byte-for-byte, folders preserved, videos stored.
  const detail = await api(`/weddings/${project.id}`), vids = await api(`/weddings/${project.id}/videos`);
  assert.equal(detail.photos.length, 8 + 2 + 2 + 4); // files + zip + folder + links (drive, 2 gallery, retried)
  assert.deepEqual(vids.videos.map(v => v.filename).sort(), ['clip.mov','clip.mp4','clip.webm','dance.mp4']);
  assert(vids.videos.find(v => v.filename === 'dance.mp4').folder_path === 'Export/Sangeet');
  for (const f of ['Export/Haldi', 'Export/Sangeet', 'folder/Reception/Stage', 'Linked/Drive']) assert(detail.events.some(e => e.name === f), f);
  for (const ext of ['png','tif','heic','avif']) {
    const p = detail.photos.find(x => x.filename === `photo.${ext}`); assert(p, ext);
    const r = await context.request.get(base + `/api/photos/${p.id}/full?download=1`);
    assert.equal(sha(await r.body()), sha(await readFile(`${fx}/photo.${ext}`)), `${ext} original preserved`);
    assert.equal((await context.request.get(base + `/api/photos/${p.id}/thumb`)).headers()['content-type'], 'image/jpeg');
  }
  console.log('PASS saved originals, folders and videos');

  // 7. Pause stops after the current item; continue finishes.
  await page.reload(); await page.locator('[data-pick]').setInputFiles(photos.slice(0, 4).map((p, i) => ({ name: `p${i}.jpg`, mimeType: 'image/jpeg', buffer: jpg })));
  await page.locator('[data-start]').click(); await page.locator('[data-stop]').click(); await waitIdle();
  assert.match(await progress(), /^[0-3] \/ 4/); await page.locator('[data-start]').click(); await waitIdle(); assert.match(await progress(), /^4 \/ 4/);
  console.log('PASS pause/continue');

  await mkdir(`${process.env.HOME}/.cache/e2e/imports`, { recursive: true });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(300);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no sideways scroll at ${width}`);
    await page.screenshot({ path: `${process.env.HOME}/.cache/e2e/imports/import-${width}.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log('PASS all import methods; screenshots at 390 and 1280');
} finally { await browser.close(); }
