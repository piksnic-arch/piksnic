// Page changes must never flash: the page background stays put, the browser cross-fades, and no recorded frame
// turns light while moving between dark inside pages. TEST_BASE=<running draft> node tests/smooth-navigation.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.TEST_BASE; assert(base, 'Set TEST_BASE to the running draft');
const browser = await chromium.launch();
try {
  for (const [label, viewport] of [['desktop', { width: 1366, height: 860 }], ['phone', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const email = `smooth-${label}-${Date.now()}@test.local`;
    const r = await context.request.post(base + '/api/signup', { headers: { Origin: base }, data: { role: 'photographer', studio: 'Smooth Studio', name: 'Smooth test', email, password: 'Local-smooth-test-42!' } });
    assert.equal(r.status(), 201);
    // Record, on every frame, the page background and every cross-fade the app starts.
    await page.addInitScript(() => {
      window.__frames = []; window.__fades = 0;
      const start = document.startViewTransition?.bind(document);
      if (start) document.startViewTransition = (cb) => { window.__fades++; return start(cb); };
      const tick = () => { if (document.body) window.__frames.push([location.pathname, document.body.className, getComputedStyle(document.body).backgroundColor]); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await page.goto(base + '/studio');
    await page.locator('.fr-nav a').first().waitFor();
    const cdp = await context.newCDPSession(page);
    const shots = [];
    cdp.on('Page.screencastFrame', async (f) => { shots.push(f.data); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 40, maxWidth: 400, everyNthFrame: 1 });
    const links = await page.locator('.fr-nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    const visits = [...links, ...links.slice().reverse()];
    for (const href of visits) {
      const link = page.locator(`.fr-nav a[href="${href}"]`);
      if (await link.isVisible()) await link.click(); else await page.evaluate((h) => document.querySelector(`.fr-nav a[href="${h}"]`).click(), href);
      await page.waitForURL('**' + href); await page.waitForTimeout(450);
    }
    await page.goBack(); await page.waitForTimeout(450); await page.goForward(); await page.waitForTimeout(450);
    await cdp.send('Page.stopScreencast');
    const { frames, fades } = await page.evaluate(() => ({ frames: window.__frames, fades: window.__fades }));
    const studioFrames = frames.filter(([p]) => p.startsWith('/studio'));
    const bad = studioFrames.filter(([, cls]) => !cls.split(' ').includes('glass'));
    assert.equal(bad.length, 0, `${label}: background dropped on ${bad.length} of ${studioFrames.length} frames: ${JSON.stringify(bad.slice(0, 3))}`);
    assert.ok(fades >= visits.length, `${label}: cross-fades ${fades} for ${visits.length} page changes`);
    // Brightness of every painted frame: the inside pages are mid-dark, a flash would be a light frame.
    const probe = await context.newPage();
    const levels = await probe.evaluate(async (list) => Promise.all(list.map((b64) => new Promise((res) => {
      const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = 40; c.height = 40; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 40, 40);
        const d = x.getImageData(0, 0, 40, 40).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; res(s / (d.length / 4)); };
      im.src = 'data:image/jpeg;base64,' + b64; }))), shots);
    const max = Math.max(...levels), min = Math.min(...levels);
    console.log(`${label}: ${visits.length + 2} page changes, ${fades} cross-fades, ${studioFrames.length} frames with background kept, ${levels.length} painted frames, brightness ${min.toFixed(0)}–${max.toFixed(0)}`);
    assert.ok(levels.length > 10, `${label}: screencast captured frames`);
    assert.ok(max < 200, `${label}: a light frame (brightness ${max.toFixed(0)}) appeared during page changes`);
    await context.close();
  }
  console.log('PASS page changes keep the background, cross-fade, and never flash light (desktop and phone)');
} finally { await browser.close(); }
