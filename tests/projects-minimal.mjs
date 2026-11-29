import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from '/opt/mind-playwright/node_modules/playwright/index.mjs';
const base = process.env.TEST_BASE;
assert(base, 'Set TEST_BASE to the local draft');
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  const api = async (path, data) => {
    const r = await context.request.post(base + '/api' + path, { headers: { Origin: base }, data });
    assert(r.ok(), `${path}: ${r.status()} ${await r.text()}`);
    return r.json();
  };
  await api('/signup', { role: 'photographer', name: 'Projects Check', studio: 'Projects Check', email: `projects-${Date.now()}@test.local`, password: 'Local-projects-check-42!' });
  const project = await api('/weddings', { couple: 'Minimal project', city: 'Pune' });
  await api('/weddings', { couple: 'Other project', status: 'delivered' });
  const r = await context.request.post(base + `/api/weddings/${project.id}/imports`, { headers: { Origin: base }, multipart: {
    full: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: await readFile(new URL('../public/demo/wedding-joke.jpg', import.meta.url)) },
    thumb: { name: 'thumb.jpg', mimeType: 'image/jpeg', buffer: await readFile(new URL('../public/demo/t/wedding-joke.jpg', import.meta.url)) }, filename: 'photo.jpg',
  } });
  assert(r.ok(), await r.text());
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await mkdir('/tmp/projects-minimal', { recursive: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + '/studio/weddings');
    await page.locator('.pj').first().waitFor();
    assert.equal(await page.locator('.pj').count(), 2);
    assert.equal(await page.locator('[data-wt="editing"], [data-st], .pj [data-status]').count(), 0);
    assert.equal(await page.locator('.pj-stat').filter({ hasText: 'Editing' }).count(), 0);
    assert.equal(await page.locator('.pj-stat').count(), 4);
    assert.equal(await page.locator('.pj [data-copylink]').count(), 0, 'no duplicate host sharing action');
    assert.equal(await page.locator('.pj [data-genkey="client"]').count(), 1);
    assert.equal(await page.locator('.pj [data-genkey="guest"]').count(), 1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
    await page.screenshot({ path: `/tmp/projects-minimal/${width}.png`, fullPage: true });
    await page.getByRole('searchbox', { name: 'Search projects' }).fill('Pune');
    assert.equal(await page.locator('.pj').count(), 1);
    await page.getByRole('searchbox', { name: 'Search projects' }).fill('no match');
    assert(await page.getByText('No projects match.', { exact: true }).isVisible());
    await page.getByRole('searchbox', { name: 'Search projects' }).fill('');
    await page.locator('[data-wt="picks"]').click();
    await page.locator('.pk').first().waitFor();
    assert.equal(await page.locator('.pk').count(), 2);
    await page.locator('[data-wt="all"]').click();
    await page.locator('.pj').first().waitFor();
  }
  assert.deepEqual(errors, []);
  console.log('PASS Projects: removed status and Editing, retained photos/sharing/client picks, search and empty state, no overflow at 1280 and 390.');
} finally { await browser.close(); }
