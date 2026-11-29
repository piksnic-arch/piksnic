// Browser check of the launch screens: forgot/reset password, legal pages, recently deleted, desktop and phone.
// Needs a local copy (TEST_BASE) whose database is the local wrangler one (reset token is inserted with wrangler).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const base = process.env.TEST_BASE || 'http://localhost:5173';
const root = new URL('../', import.meta.url).pathname;
const photo = await readFile(new URL('../public/demo/wedding-kiss.jpg', import.meta.url));
const browser = await chromium.launch();
const errors = [];
const sql = (command) => execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB', '--local', '--command', command], { cwd: root, stdio: 'pipe' }).toString();
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 850 }], ['phone', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport });
    await ctx.route('https://accounts.google.com/**', (r) => r.abort());
    const p = await ctx.newPage(); p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
    const email = `launch-${Date.now()}-${label}@test.local`;
    // Sign up as a photographer through the real form.
    await p.goto(base + '/signup?as=photographer');
    await p.getByRole('link', { name: 'Terms' }).waitFor();
    assert.equal(await p.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href'), '/privacy');
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Launch-test-pass-1');
    await p.getByRole('button', { name: 'Continue' }).click();
    await p.fill('[name=name]', 'Launch Tester'); await p.fill('[name=studio]', 'Launch Studio');
    await p.getByRole('button', { name: /Create my studio/i }).click();
    await p.waitForURL(/\/studio/);
    // Log out, then use Forgot password from the login page.
    await p.evaluate(() => fetch('/api/logout', { method: 'POST' }));
    await p.goto(base + '/login');
    await p.getByRole('link', { name: 'Forgot password?' }).click();
    await p.waitForURL(/\/forgot-password$/);
    await p.getByRole('heading', { name: 'Forgot your password?' }).waitFor();
    await p.fill('[name=email]', email);
    await p.getByRole('button', { name: 'Send reset link' }).click();
    // Locally there is no email provider: the page must say so instead of pretending.
    await p.getByText(/not available yet|Reset link sent/).waitFor();
    // A reset link (as the email would contain) sets a new password and signs in.
    const token = randomBytes(32).toString('hex');
    sql(`INSERT INTO password_resets (token_hash, user_id, expires_at) SELECT '${createHash('sha256').update(token).digest('hex')}', id, datetime('now','+1 hour') FROM users WHERE email = '${email}'`);
    await p.goto(base + '/reset-password?token=' + token);
    await p.getByRole('heading', { name: 'Choose a new password' }).waitFor();
    assert.equal(new URL(p.url()).search, '', 'token removed from the address bar');
    await p.fill('[name=password]', 'Brand-new-pass-2'); await p.fill('[name=again]', 'Different-pass-3');
    await p.getByRole('button', { name: 'Save new password' }).click();
    await p.getByText('The two passwords are not the same.').waitFor();
    await p.fill('[name=again]', 'Brand-new-pass-2');
    await p.getByRole('button', { name: 'Save new password' }).click();
    await p.waitForURL(/\/studio/);
    // Reusing the link fails clearly.
    await p.evaluate(() => fetch('/api/logout', { method: 'POST' }));
    await p.goto(base + '/reset-password?token=' + token);
    await p.fill('[name=password]', 'Another-pass-44'); await p.fill('[name=again]', 'Another-pass-44');
    await p.getByRole('button', { name: 'Save new password' }).click();
    await p.getByText(/expired or was already used/).waitFor();
    await p.goto(base + '/login');
    await p.fill('[name=email]', email); await p.fill('[name=password]', 'Brand-new-pass-2');
    await p.getByRole('button', { name: 'Log in', exact: true }).click();
    await p.waitForURL(/\/studio/);
    // Upload, delete and restore a photo from Recently deleted.
    const w = await (await p.request.post(base + '/api/weddings', { headers: { Origin: base }, data: { couple: 'Restore test' } })).json();
    await p.goto(`${base}/studio/weddings/${w.id}/photos`);
    await p.locator('.upl').setInputFiles({ name: 'kiss.jpg', mimeType: 'image/jpeg', buffer: photo });
    await p.waitForFunction(() => document.querySelectorAll('#grid .ph').length === 1, null, { timeout: 90000 });
    await p.locator('[data-select]').click();
    await p.locator('[data-selall]').click();
    await p.locator('[data-seldel]').click();
    await p.getByText(/Recently deleted” for 30 days/).waitFor();
    await p.getByRole('button', { name: /^Delete 1$/ }).last().click();
    await p.waitForFunction(() => document.querySelectorAll('#grid .ph').length === 0);
    await p.getByRole('button', { name: 'Recently deleted' }).click();
    await p.getByText('kiss.jpg').waitFor();
    await p.locator('[data-trash-all]').check();
    await p.getByRole('button', { name: 'Restore selected' }).click();
    await p.waitForFunction(() => document.querySelectorAll('#grid .ph').length === 1, null, { timeout: 15000 });
    // The original file came along: download returns more bytes than the gallery copy.
    const id = await p.locator('#grid .ph').first().getAttribute('data-id');
    const view = await p.request.get(`${base}/api/photos/${id}/full`), dl = await p.request.get(`${base}/api/photos/${id}/full?download=1`);
    assert.equal((await dl.body()).byteLength, photo.byteLength, 'download is the untouched original');
    assert.ok((await view.body()).byteLength > 0);
    // Legal pages render in the site's design.
    await p.goto(base + '/privacy');
    await p.getByRole('heading', { name: 'Privacy Policy' }).waitFor();
    await p.getByRole('heading', { name: 'Grievance Officer' }).waitFor();
    await p.getByRole('link', { name: 'Terms of Service' }).click();
    await p.getByRole('heading', { name: 'Terms of Service', level: 1 }).waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    assert.equal(overflow, false, `${label}: legal page wider than the screen`);
    await p.screenshot({ path: `/tmp/launch-${label}-terms.png` });
    await p.goto(base + '/');
    await p.locator('.lx-foot a[href="/privacy"]').waitFor({ state: 'attached' });
    await p.goto(base + '/forgot-password'); await p.screenshot({ path: `/tmp/launch-${label}-forgot.png` });
    await ctx.close();
    console.log(`PASS ${label}: sign-up shows Terms/Privacy, forgot password, reset link (mismatch, success, single use), login with new password, delete → Recently deleted, legal pages`);
  }
  assert.equal(errors.length, 0, errors.join('\n'));
} finally { await browser.close(); }
