import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const base = process.env.TEST_BASE;
assert(base && process.env.HEIC_FIXTURE, 'Set TEST_BASE and HEIC_FIXTURE (a real HEIC photo).');
const heic = await readFile(process.env.HEIC_FIXTURE);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN } : {}) });
const context = await browser.newContext();
const page = await context.newPage();
const api = async (path, data) => {
  const r = await context.request.fetch(base + '/api' + path, { method: data ? 'POST' : 'GET', data, headers: { Origin: base } });
  assert(r.ok(), `${path}: ${r.status()} ${await r.text()}`);
  return r.json();
};
try {
  await api('/signup', { role: 'photographer', name: 'HEIC Test', studio: 'HEIC Test', email: `heic-${Date.now()}@test.local`, password: 'Local-test-only-42!' });
  const project = await api('/weddings', { couple: 'HEIC upload test' });
  const other = await api('/weddings', { couple: 'Separate event' });
  // Prove uploads still work when face models cannot be downloaded.
  await page.route('**/models/**', route => route.abort());
  await page.goto(base + `/studio/weddings/${project.id}/photos`);
  await page.locator('.upl').waitFor({ state: 'attached' });
  const accept = await page.locator('.upl').getAttribute('accept');
  for (const ext of ['.heic', '.heif', '.webp', '.png', '.jpg']) assert(accept.includes(ext));
  const raster = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 40; c.height = 30;
    c.getContext('2d').fillRect(0, 0, 40, 30);
    return ['image/jpeg','image/png','image/webp'].map(type => c.toDataURL(type));
  });
  const fixtures = [
    { name: 'phone.HEIC', mimeType: 'image/heic', buffer: heic },
    { name: 'phone.heif', mimeType: '', buffer: heic },
    ...raster.map((uri, i) => ({ name: 'camera.' + ['jpg','png','webp'][i], mimeType: ['image/jpeg','image/png','image/webp'][i], buffer: Buffer.from(uri.split(',')[1], 'base64') })),
  ];
  await page.locator('.upl').setInputFiles(fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#grid .ph').length === 5, null, { timeout: 90000 });
  const detail = await api(`/weddings/${project.id}`);
  assert.equal(detail.photos.length, 5);
  assert.equal((await api(`/weddings/${other.id}`)).photos.length, 0);
  assert(detail.photos.every(p => p.width > 0 && p.height > 0));
  const photo = detail.photos.find(p => p.filename === 'phone.HEIC'); assert(photo);
  const download = await context.request.get(base + `/api/photos/${photo.id}/full?download=1`);
  assert(download.ok()); assert.equal(download.headers()['content-type'], 'image/jpeg');
  assert.equal((await download.body()).readUInt16BE(0), 0xffd8);
  await page.locator('.upl').setInputFiles({ name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not a photo') });
  await page.getByText(/This HEIC\/HEIF photo could not be converted/).waitFor();
  assert.equal((await api(`/weddings/${project.id}`)).photos.length, 5);
  for (const width of [390,1280]) {
    await page.setViewportSize({ width, height: 850 });
    assert(await page.locator('.upload-box').isVisible());
    assert(await page.locator('.upload-box label').isVisible());
  }
  console.log('PASS real HEIC and extension-only HEIF, JPG/PNG/WebP uploads; JPEG download; face-model failure; corrupt-file rejection; project isolation; phone and desktop upload controls.');
} finally { await browser.close(); }
