// Isolated frontend audit. Run: node tests/audit-browser.mjs
// Uses only local 5179 and synthetic accounts. Does not build, publish, or stop services.
import { chromium, firefox, webkit } from '/opt/mind-playwright/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const base = process.env.AUDIT_BASE || 'http://127.0.0.1:5179';
assert.equal(new URL(base).origin, 'http://127.0.0.1:5179', 'Audit writes restricted to isolated local backend');
const out = process.env.HOME + '/.cache/e2e/full-audit';
await mkdir(out, { recursive: true });
const report = { started: new Date().toISOString(), base, engines: [], cases: [], pages: [], errors: [], network: [], notes: ['Google SDK blocked deliberately: real Google sign-in excluded, no unauthorized-origin errors treated as bugs.', 'Local navigation timings are not real-world benchmarks.', 'Accessibility uses DOM/keyboard checks, not a complete WCAG audit.'] };
let ready = false;
for (let i = 0; i < 30; i++) { try { const r = await fetch(base + '/api/me'); if (r.ok && (r.headers.get('content-type') || '').includes('json')) { ready = true; break; } } catch {} await new Promise(r => setTimeout(r, 2000)); }
assert.ok(ready, 'Isolated real backend unavailable after 60 seconds');
const wait = ms => new Promise(r => setTimeout(r, ms));
let active = '', currentPage;
async function test(name, run) { active = name; const start = Date.now(); try { await run(); report.cases.push({ name, status: 'pass', ms: Date.now() - start }); } catch (e) { const screenshot = `${out}/${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 110)}-failure.png`; await currentPage?.screenshot({ path: screenshot, fullPage: true }).catch(() => {}); report.cases.push({ name, status: 'fail', error: String(e.message).slice(0, 900), screenshot, url: currentPage?.url(), text: (await currentPage?.locator('body').innerText().catch(() => '') || '').slice(0, 1600) }); } }
for (const engine of [chromium, firefox, webkit]) {
  let browser;
  try { browser = await engine.launch({ headless: true }); report.engines.push({ name: engine.name(), status: 'launched', executable: engine === chromium ? '/opt/mind-playwright/browsers/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell' : engine.executablePath(), note: engine === chromium ? 'Chromium headless-shell selected by Playwright; full Chrome executable is absent' : '' }); }
  catch (e) { report.engines.push({ name: engine.name(), status: 'omitted', reason: e.message.split('\n').slice(0, 3).join(' ') }); continue; }
  try {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      const page = await context.newPage(); currentPage = page; page.setDefaultTimeout(4000);
      const prefix = `${engine.name()}-${width}`;
      await context.route('https://accounts.google.com/**', r => r.abort());
      page.on('pageerror', e => { if (report.errors.length < 70) report.errors.push({ case: active, message: e.message.slice(0, 700) }); });
      page.on('console', m => { if (m.type() === 'error' && !/accounts.google|gsi\/|ERR_FAILED|net::ERR|Failed to load resource/.test(m.text()) && report.errors.length < 70) report.errors.push({ case: active, console: m.text().slice(0, 500) }); });
      page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 400 && report.network.length < 80) report.network.push({ case: active, url: r.url().replace(base, ''), status: r.status() }); });
      const go = async path => { await page.goto(base + path); await page.locator('#app').waitFor(); await wait(180); };
      const shot = name => page.screenshot({ path: `${out}/${prefix}-${name}.png`, fullPage: true });
      async function inventory(name) {
        const data = await page.evaluate(() => {
          const visible = e => !!(e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
          const nameOf = e => e.getAttribute('aria-label') || (e.labels && [...e.labels].map(l => l.textContent.trim()).join(' ')) || e.getAttribute('title') || e.textContent.trim();
          const controls = [...document.querySelectorAll('a,button,input,select,textarea')].filter(visible).map(e => ({ tag: e.tagName, type: e.type || '', name: nameOf(e).slice(0, 100), href: e.getAttribute('href'), role: e.getAttribute('role') }));
          return { path: location.pathname + location.search, title: document.title, description: !!document.querySelector('meta[name=description]'), canonical: !!document.querySelector('link[rel=canonical]'), h1: document.querySelectorAll('h1').length, width: innerWidth, scrollWidth: document.documentElement.scrollWidth, controls: controls.slice(0, 100), unnamed: controls.filter(c => !c.name && c.type !== 'hidden'), imagesWithoutAlt: document.querySelectorAll('img:not([alt])').length, brokenImages: [...document.images].filter(i => i.complete && !i.naturalWidth).map(i => i.getAttribute('src')).slice(0, 10), timings: { domContentLoaded: performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd } };
        });
        report.pages.push({ engine: engine.name(), name, ...data });
        assert.ok(data.scrollWidth <= width + 1, `Horizontal overflow: ${data.scrollWidth} at ${width}`);
      }
      await test(prefix + ' landing links/pricing/modal keyboard', async () => {
        await go('/'); await page.getByRole('heading', { name: /Store, share and deliver/ }).waitFor();
        await inventory('landing');
        for (const hash of ['features', 'pricing']) assert.equal(await page.locator('#' + hash).count(), 1);
        const price = await page.locator('[data-v=price]').first().innerText();
        await page.locator('[data-bill=y]').click(); assert.notEqual(await page.locator('[data-v=price]').first().innerText(), price);
        await page.locator('[data-sales]').click(); await page.locator('dialog').waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.name), 'name');
        report.pages.push({ name: 'sales-dialog', width, accessibleName: await page.locator('dialog').getAttribute('aria-labelledby') });
        await shot('sales'); await page.keyboard.press('Escape'); assert.equal(await page.locator('dialog').count(), 0);
      });
      await test(prefix + ' clean public copy without development credits', async () => {
        await go('/');
        assert.equal(await page.locator('.lx-trust,.lx-rev').count(), 0, 'Placeholder testimonials must not be presented as customer proof');
        const text = await page.locator('body').innerText();
        assert.doesNotMatch(text, /Wikimedia|Photo credits|Sample gallery photos|Trusted by 5K|average rating|Automated reminders|AI powered|Most popular|One simple plan/i);
        assert.ok(text.includes('Shoot calendar') && text.includes('Team & tasks'));
        assert.equal(await page.locator('[data-credits],a[href="#photo-credits"]').count(), 0);
        assert.match(await page.locator('.lx-foot').innerText(), /©.*piksnic/i);
        assert.ok(await page.getByRole('link', { name: 'Guest? Find your photos', exact: true }).isVisible());
        await shot('clean-landing');
      });
      await test(prefix + ' modal has programmatic accessible name', async () => {
        await page.locator('[data-sales]').click(); const dialog = page.locator('dialog'); await dialog.waitFor();
        const labelled = await dialog.evaluate(d => !!(d.getAttribute('aria-label') || (d.getAttribute('aria-labelledby') || '').split(' ').some(id => document.getElementById(id)?.textContent.trim())));
        await page.keyboard.press('Escape'); assert.ok(labelled, 'Dialog heading is not associated through aria-labelledby or aria-label');
      });
      await test(prefix + ' role picker keyboard and history', async () => {
        await go('/signup'); await page.locator('[data-role=photographer]').focus(); await page.keyboard.press('Enter');
        await page.getByRole('heading', { name: 'Create your login' }).waitFor();
        await page.locator('[data-back]').click(); await page.getByRole('heading', { name: 'Who are you?' }).waitFor();
        for (const role of ['client', 'guest']) { await go('/signup?as=' + role); await page.getByRole('heading', { name: 'Create your login' }).waitFor(); assert.equal(await page.locator('[name=key]').count(), 0); await inventory(role + '-signup'); }
      });
      await test(prefix + ' public missing routes/private guards', async () => {
        for (const [path, expected] of [['/not-a-real-page','Page not found'], ['/invite/00000000000000000000000000000000','Invite not found'], ['/p/000000000000000000000000','Gallery'], ['/g/NOTREAL123','Wedding not found']]) { await go(path); await page.getByText(expected, { exact: false }).first().waitFor(); await inventory(path); }
        await go('/studio/settings'); await page.getByRole('heading', { name: 'Log in', exact: true }).waitFor(); assert.match(page.url(), /next=/);
        await go('/find'); await page.getByRole('heading', { name: 'Create your login' }).waitFor();
      });
      await test(prefix + ' failed login network feedback', async () => {
        await go('/login'); await page.locator('[name=email]').fill('nobody@example.invalid'); await page.locator('[name=password]').fill('Synthetic-audit-123!');
        await page.route('**/api/login', r => r.abort('failed'));
        await page.locator('[type=submit]').click(); await page.getByRole('alert').filter({ hasText: 'No internet connection' }).waitFor();
        assert.ok(await page.locator('[type=submit]').isEnabled()); await page.unroute('**/api/login');
      });
      const email = `audit-${Date.now()}-${width}@example.invalid`;
      await test(prefix + ' real photographer signup', async () => {
        await go('/signup?as=photographer');
        await page.locator('[name=email]').fill(email); await page.locator('[name=password]').fill('Synthetic-audit-123!'); await page.getByRole('button', { name: 'Continue', exact: true }).click();
        await page.locator('[name=name]').fill('Audit Synthetic'); await page.locator('[name=studio]').fill('Audit isolated studio'); await page.getByRole('button', { name: 'Create my studio' }).click();
        await page.locator('[data-upload]').waitFor({ timeout: 10000 }); await page.locator('.wl').waitFor({ state: 'detached', timeout: 5000 });
        assert.equal(new URL(page.url()).pathname, '/studio'); await inventory('empty-dashboard');
      });
      let wid, guestKey, hostKey, wedding;
      await test(prefix + ' dashboard new-project dialog validation/create', async () => {
        await page.locator('[data-upload]').click(); const d = page.locator('dialog'); await d.waitFor();
        await d.locator('[type=submit]').click(); await d.getByRole('alert').filter({ hasText: 'Please give' }).waitFor();
        await d.locator('[name=couple]').fill('Audit wedding'); await d.locator('[name=start_date]').fill('2026-12-10'); await d.locator('[name=end_date]').fill('2026-12-09');
        await d.locator('[type=submit]').click(); await d.getByRole('alert').filter({ hasText: 'last day' }).waitFor();
        await d.locator('[name=end_date]').fill('2026-12-11'); await d.locator('[type=submit]').click();
        await page.locator('.upload-box').waitFor(); wid = Number(new URL(page.url()).pathname.split('/')[3]); assert.ok(wid); await shot('photos');
      });
      for (const section of ['', 'calendar', 'weddings', 'storage', 'team', 'settings']) await test(prefix + ' navigate ' + (section || 'dashboard'), async () => {
        await page.locator(`.fr-nav a[data-k="${section}"]`).click(); await page.locator('#view .pad').waitFor(); await wait(180); assert.equal(await page.getByText('Could not load this page', { exact: true }).count(), 0); await inventory('studio/' + section); if (section === 'settings') await shot('settings');
      });
      await test(prefix + ' settings invalid password and network save', async () => {
        const f = page.locator('form[data-f=password]'); await f.locator('[name=password]').fill('12345678'); await f.locator('[name=password2]').fill('different'); await f.locator('[type=submit]').click(); await f.getByRole('alert').filter({ hasText: 'different' }).waitFor();
        await page.route('**/api/studio', r => r.fulfill({ status: 503, json: { error: 'Audit simulated unavailable' } }));
        const studio = page.locator('form[data-f=studio]'); await studio.locator('[type=submit]').click(); await studio.getByRole('alert').filter({ hasText: 'Audit simulated' }).waitFor(); assert.ok(await studio.locator('[type=submit]').isEnabled()); await page.unroute('**/api/studio');
      });
      await test(prefix + ' delayed previous route must not overwrite settings', async () => {
        const overview = await (await context.request.get(base + '/api/overview')).json();
        let seen; const started = new Promise(r => { seen = r; });
        await page.route('**/api/overview', async r => { seen(); await wait(650); await r.fulfill({ json: overview }).catch(() => {}); });
        await page.locator('.fr-nav a[data-k=""]').click(); await started;
        await page.locator('.fr-nav a[data-k=settings]').click(); await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
        await wait(800); assert.ok(await page.getByRole('heading', { name: 'Settings', exact: true }).isVisible(), 'Old dashboard response overwrote Settings despite settings URL');
        await page.unroute('**/api/overview');
      });
      await page.unroute('**/api/overview');
      await test(prefix + ' studio session-expiry must not redirect-loop', async () => {
        await page.route('**/api/overview', async r => { await wait(40); await r.fulfill({ status: 401, json: { error: 'Audit session expired' } }).catch(() => {}); });
        await go('/studio'); await wait(500); report.pages.push({ name: 'session-expiry', width, url: page.url(), text: (await page.locator('#view').innerText().catch(() => '')).slice(0, 250) });
        assert.ok(await page.getByRole('heading', { name: 'Log in', exact: true }).isVisible(), 'Expired session redirects back to studio instead of usable login'); await page.unroute('**/api/overview');
      });
      await page.unroute('**/api/overview');
      await test(prefix + ' page-load network failure and retry', async () => {
        await page.route('**/api/overview', r => r.abort('failed')); await go('/studio/calendar'); await page.getByRole('heading', { name: 'Could not load this page' }).waitFor(); await page.getByText('No internet connection. Please try again.').waitFor();
        await page.unroute('**/api/overview'); await page.getByRole('button', { name: 'Try again' }).click(); await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
      });
      await test(prefix + ' calendar add/dialog tab focus and cancel', async () => {
        await page.locator('[data-add]').first().click(); const d = page.locator('dialog'); await d.waitFor();
        await d.locator('[type=submit]').click(); await d.getByRole('alert').filter({ hasText: 'Please enter a title' }).waitFor();
        for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('dialog')), 'Focus escaped to background control'); }
        await page.keyboard.press('Escape'); assert.equal(await page.locator('dialog').count(), 0);
      });
      if (wid) {
        for (const tab of ['overview','photos','gallery','tasks','guests']) await test(prefix + ' project ' + tab, async () => { await go(`/studio/weddings/${wid}/${tab}`); await page.locator('#tab').waitFor(); await wait(220); await inventory('project/' + tab); });
        await test(prefix + ' photo upload keyboard accessibility', async () => {
          await go(`/studio/weddings/${wid}/photos`); await page.locator('.upload-box').waitFor();
          const reachable = await page.locator('label').filter({ hasText: 'Choose photos' }).evaluate(label => label.tabIndex >= 0 || [...label.querySelectorAll('input')].some(i => !i.hidden && i.tabIndex >= 0));
          assert.ok(reachable, 'Choose photos is a non-focusable label wrapping a hidden input; keyboard cannot open file picker');
        });
        await test(prefix + ' team optimistic update handles failure', async () => {
          const r = await context.request.post(base + '/api/crew', { data: { name: 'Synthetic editor', role: 'Editor' }, headers: { origin: base } }); assert.ok(r.ok(), `Synthetic crew setup: ${r.status()} ${await r.text()}`);
          await go('/studio/team'); await page.locator('[data-active]').waitFor();
          const before = report.errors.length; await page.route('**/api/crew/*', r => r.abort('failed'));
          await page.locator('[data-active]').first().click(); await wait(250);
          assert.equal(report.errors.slice(before).filter(x => x.message?.includes('No internet')).length, 0, 'Unhandled rejection from team action; no inline error/toast'); await page.unroute('**/api/crew/*');
        });
        await page.unroute('**/api/crew/*');
      }
      await test(prefix + ' guest real signup invalid key recovery', async () => {
        if (wid) {
          const guest = await context.request.post(base + `/api/weddings/${wid}/keys`, { data: { role: 'guest' }, headers: { origin: base } }); assert.ok(guest.ok(), `Synthetic key setup: ${guest.status()} ${await guest.text()}`); guestKey = (await guest.json()).key;
          const host = await context.request.post(base + `/api/weddings/${wid}/keys`, { data: { role: 'client' }, headers: { origin: base } }); assert.ok(host.ok()); hostKey = (await host.json()).key;
          wedding = (await (await context.request.get(base + `/api/weddings/${wid}`)).json()).wedding;
        }
        const loggedOut = await context.request.post(base + '/api/logout', { data: {}, headers: { origin: base } }); assert.ok(loggedOut.ok()); await go('/signup?as=guest');
        await page.locator('[name=name]').fill('Synthetic Guest'); await page.locator('[name=email]').fill('guest-' + email); await page.locator('[name=password]').fill('Synthetic-audit-123!'); await page.locator('[type=submit]').click();
        await page.locator('[name=key]').waitFor(); await page.locator('[type=submit]').click(); await page.getByRole('alert').filter({ hasText: 'Please fill' }).waitFor();
        await page.locator('[name=key]').fill('NOPE-NOPE-NOPE'); await page.locator('[type=submit]').click(); await page.getByRole('alert').filter({ hasText: /./ }).waitFor(); assert.ok(await page.locator('[type=submit]').isEnabled()); await inventory('guest-key'); await shot('guest-key');
      });
      if (guestKey) await test(prefix + ' real role-specific keys and camera fallback', async () => {
        await page.locator('[name=key]').fill(hostKey); await page.locator('[type=submit]').click(); await page.getByRole('alert').filter({ hasText: /./ }).waitFor();
        assert.match(page.url(), /signup/, 'Host key must not grant guest access');
        await page.locator('[name=key]').fill(guestKey); await page.locator('[type=submit]').click();
        await page.getByRole('heading', { name: 'Audit wedding', exact: true }).waitFor();
        await inventory('guest-gallery');
        await go('/g/' + wedding.guest_code);
        await page.getByRole('heading', { name: 'Find your photos', exact: true }).waitFor();
        await inventory('guest-finder'); await page.locator('[name=consent]').check(); await page.getByRole('button', { name: 'Take a selfie' }).click();
        await page.getByText(/Camera not available|No camera was found/).waitFor();
        await shot('camera-fallback'); await page.locator('[data-back]').click(); await page.getByRole('heading', { name: 'Find your photos', exact: true }).waitFor();
      });
      if (wedding) await test(prefix + ' undated gallery has no placeholder subtitle', async () => {
        const route = '**/api/gallery/' + wedding.gallery_token;
        const response = await context.request.get(base + '/api/gallery/' + wedding.gallery_token); assert.ok(response.ok());
        const data = await response.json();
        await page.route(route, r => r.fulfill({ json: { ...data, start_date: '', end_date: '', subtitle: '' } }));
        try {
          await go('/p/' + wedding.gallery_token);
          await page.getByRole('heading', { name: 'Audit wedding', exact: true }).waitFor();
          assert.equal(await page.locator('.gal-date').count(), 0);
          assert.doesNotMatch(await page.locator('body').innerText(), /Date not set|December 3rd, 2026/);
        } finally { await page.unroute(route); }
      });
      if (wedding) await test(prefix + ' guest deletion wording protects gallery-photo meaning', async () => {
        const route = '**/api/g/' + wedding.guest_code + '/me';
        await page.route(route, r => r.fulfill({ json: { photos: [], people: 1 } }));
        try {
          await go('/g/' + wedding.guest_code);
          await page.getByRole('button', { name: 'Delete my face code', exact: true }).waitFor();
          const confirmation = page.waitForEvent('dialog');
          const click = page.locator('[data-forget]').click();
          const dialog = await confirmation;
          assert.match(dialog.message(), /face codes and search results/);
          assert.match(dialog.message(), /Gallery photos will not be deleted/);
          await dialog.dismiss(); await click;
        } finally { await page.unroute(route); }
      });
      if (wedding) await test(prefix + ' gallery title resets on leaving gallery', async () => {
        await go('/p/' + wedding.gallery_token); await page.getByRole('heading', { name: 'Audit wedding', exact: true }).waitFor();
        const galleryTitle = await page.title();
        // Simulate a same-document history traversal through the existing router listener.
        await page.evaluate(() => { history.pushState(null, '', '/'); dispatchEvent(new PopStateEvent('popstate')); });
        await page.getByRole('heading', { name: /Store, share and deliver/ }).waitFor();
        assert.notEqual(await page.title(), galleryTitle, 'Gallery title remains on public homepage after SPA navigation');
      });
      await context.close();
    }
  } finally { await browser.close(); }
}
assert.ok(report.engines.some(e => e.status === 'launched'), 'No browser engine available');
report.finished = new Date().toISOString();
report.summary = { passed: report.cases.filter(c => c.status === 'pass').length, failed: report.cases.filter(c => c.status === 'fail').length, pages: report.pages.length };
await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report.summary, engines: report.engines, failures: report.cases.filter(c => c.status === 'fail'), errors: report.errors, output: out + '/report.json' }, null, 2));
// Failures are audit findings, not a fatal runner failure. Strict CI mode is opt-in.
if (process.env.AUDIT_STRICT === '1' && report.summary.failed) process.exitCode = 1;
