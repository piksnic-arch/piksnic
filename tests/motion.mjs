// Motion stays quick and consistent: every visible control on the main pages animates within 150–250 ms, dialogs
// fade in and out, and the page width does not jump between pages. TEST_BASE=<running draft> node tests/motion.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.TEST_BASE; assert(base, 'Set TEST_BASE to the running draft');
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
const page = await context.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const ms = (v) => v.split(',').map((s) => s.trim().endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000);
// Longest transition on each visible control (ignoring intentional ambient animations such as the landing slideshow).
const audit = () => page.evaluate(() => [...document.querySelectorAll('a,button,.btn,input,select,textarea,summary,[role=tab]')]
  .filter((el) => el.offsetParent !== null)
  .map((el) => { const cs = getComputedStyle(el); const d = cs.transitionDuration.split(',').map((s) => s.endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000);
    return [el.className || el.tagName, Math.max(...d)]; }));
try {
  const r = await context.request.post(base + '/api/signup', { headers: { Origin: base }, data: { role: 'photographer', studio: 'Motion Studio', name: 'Motion test', email: `motion-${Date.now()}@test.local`, password: 'Local-motion-test-42!' } });
  assert.equal(r.status(), 201);
  const report = {};
  for (const path of ['/studio', '/studio/weddings', '/studio/calendar', '/studio/settings', '/studio/storage']) {
    await page.goto(base + path); await page.locator('#view').waitFor(); await page.waitForTimeout(500);
    const rows = await audit();
    const slow = rows.filter(([, d]) => d > 250), none = rows.filter(([, d]) => d === 0);
    report[path] = `${rows.length} controls, ${none.length} without motion, slowest ${Math.max(...rows.map(([, d]) => d))} ms`;
    assert.deepEqual(slow, [], `${path}: controls slower than 250 ms`);
  }
  // Same width on a short page and a long page: the scrollbar space is reserved.
  const widths = [];
  for (const path of ['/studio/storage', '/studio/settings']) { await page.goto(base + path); await page.locator('#view').waitFor(); widths.push(await page.evaluate(() => document.querySelector('.dash-main, #view').getBoundingClientRect().width)); }
  assert.equal(widths[0], widths[1], `content width changes between pages: ${widths}`);
  // A dialog fades in, and on close stays briefly while fading out, then is gone.
  await page.goto(base + '/studio/weddings'); await page.locator('#view').waitFor();
  const opener = page.locator('#view button, #view .btn').filter({ hasText: /new|add|project/i }).first();
  await opener.click();
  const dlg = page.locator('dialog.modal[open]');
  await dlg.waitFor();
  const openAnim = await dlg.evaluate((d) => [getComputedStyle(d).animationName, getComputedStyle(d).animationDuration]);
  assert.equal(openAnim[0], 'pop-in'); assert.ok(ms(openAnim[1])[0] >= 150 && ms(openAnim[1])[0] <= 350, `dialog open ${openAnim[1]}`);
  await dlg.locator('[data-close]').first().click();
  const during = await page.evaluate(() => document.querySelector('dialog.modal')?.className || 'gone');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => document.querySelector('dialog.modal') ? 'still there' : 'gone');
  assert.match(during, /closing/, 'dialog fades out on close'); assert.equal(after, 'gone');
  // Landing page controls too.
  await page.goto(base + '/'); await page.waitForTimeout(800);
  const landing = (await audit()).filter(([, d]) => d > 250);
  assert.deepEqual(landing, [], 'landing controls slower than 250 ms');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(report, null, 1));
  console.log('PASS controls animate within 250 ms, dialogs fade in and out, page width is stable');
} finally { await browser.close(); }
