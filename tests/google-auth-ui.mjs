// Browser contract checks. The Google SDK and account responses are simulated,
// not proof of a real Google-account login. Starts a static preview when B is absent.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const base = process.env.B || 'http://localhost:5178';
let server;
if (!process.env.B) {
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '5178', '--strictPort'], { stdio: 'ignore' });
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base)).ok) { ready = true; break; } } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'Static preview must start');
}
const browser = await chromium.launch({ headless: true });
try {
  const screenshots = process.env.HOME + '/.cache/e2e/google-flow';
  await mkdir(screenshots, { recursive: true });
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let viewerUser = null;
    await page.route('**/api/me', (r) => r.fulfill({ json: { user: viewerUser } }));
    await page.route('**/api/auth/google/config', (r) => r.fulfill({ json: { client_id: '', nonce: 'test-nonce' } }));
    await page.goto(base + '/');
    await page.getByRole('heading', { name: /Store, share and deliver/ }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Log in', exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'Get started', exact: true }).count(), 0);
    assert.ok(await page.getByRole('link', { name: 'Start for free', exact: true }).isVisible());
    assert.ok(await page.getByRole('link', { name: 'Guest? Find your photos', exact: true }).isVisible());
    await page.goto(base + '/login');
    await page.getByText('Google sign-in is not available yet.', { exact: false }).waitFor();
    assert.ok(await page.locator('body').evaluate((el) => el.classList.contains('ob-page')));
    assert.ok(await page.locator('input[name=email]').isVisible());
    assert.ok(await page.locator('input[name=password]').isVisible());
    assert.equal(await page.locator('dialog').count(), 0);
    await page.unroute('**/api/auth/google/config');
    await page.route('**/api/auth/google/config', (r) => r.fulfill({ json: { client_id: 'test-client', nonce: 'test-nonce' } }));
    await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'application/javascript', body: `window.google={accounts:{id:{initialize(options){window.googleOptions=options},renderButton(slot,options){window.googleButtonOptions=options;const b=document.createElement('button');b.type='button';b.textContent='Continue with Google';b.style.width=options.width+'px';b.style.height='40px';b.style.background='#fff';b.style.color='#1f1f1f';b.style.border='1px solid #747775';b.style.borderRadius='4px';b.onclick=()=>{options.click_listener?.();if(!window.blockGooglePopup)window.googleOptions.callback({credential:'simulated-google-credential'})};slot.append(b)}}}};` }));
    let mode = 'error', submitted;
    await page.route('**/api/auth/google', (r) => r.fulfill(mode === 'error' ? { status: 401, json: { error: 'Google sign-in could not be verified. Please try again.' } } : { json: { signup_required: true, name: 'Google Photographer', email: 'photographer@gmail.com' } }));
    await page.route('**/api/signup', async (r) => {
      submitted = r.request().postDataJSON();
      await r.fulfill({ status: 400, json: { error: 'Simulated submission received' } });
    });
    await page.goto(base + '/signup');
    await page.getByRole('button', { name: 'Photographer Run your studio, deliver galleries' }).click();
    await page.getByRole('button', { name: 'Continue with Google', exact: true }).waitFor();
    assert.ok(await page.getByRole('heading', { name: 'Create your login' }).isVisible());
    assert.equal(await page.locator('input[name=studio]').isVisible(), false);
    assert.equal(await page.evaluate(() => window.googleOptions.ux_mode), 'popup');
    assert.equal(await page.evaluate(() => window.googleOptions.nonce), 'test-nonce');
    const buttonOptions = await page.evaluate(() => window.googleButtonOptions);
    assert.equal(buttonOptions.theme, 'outline');
    assert.equal(buttonOptions.shape, 'rectangular');
    assert.equal(buttonOptions.logo_alignment, 'left');
    const slotWidth = await page.locator('[data-google]').evaluate((el) => el.getBoundingClientRect().width);
    assert.ok(Math.abs(buttonOptions.width - Math.min(400, slotWidth)) < 2);
    assert.ok(await page.getByText('or continue with email', { exact: true }).isVisible());
    await page.screenshot({ path: `${screenshots}/${width}-login.png` });
    // The Google click gives immediate feedback, including when no callback arrives.
    await page.clock.install();
    await page.evaluate(() => { window.blockGooglePopup = true; });
    await page.getByRole('button', { name: 'Continue with Google', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Continue in the Google window' }).waitFor();
    await page.clock.fastForward(12001);
    await page.getByRole('status').filter({ hasText: 'Allow pop-ups' }).waitFor();
    const fallback = page.getByRole('link', { name: 'Open this same sign-in page in a new tab' });
    assert.ok(await fallback.isVisible());
    assert.equal(await fallback.getAttribute('href'), page.url());
    assert.equal(await fallback.getAttribute('target'), '_blank');
    await page.evaluate(() => { window.blockGooglePopup = false; });
    await page.getByRole('button', { name: 'Continue with Google', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'could not be verified' }).waitFor();
    mode = 'new';
    await page.getByRole('button', { name: 'Continue with Google', exact: true }).click();
    await page.getByRole('heading', { name: 'About your studio' }).waitFor();
    assert.equal(await page.locator('input[name=name]').inputValue(), 'Google Photographer');
    assert.ok(await page.locator('body').evaluate((el) => el.classList.contains('ob-page')));
    assert.equal(new URL(page.url()).pathname, '/signup');
    assert.equal(await page.locator('input[name=password]').isVisible(), false);
    await page.locator('input[name=studio]').fill('Google Studio');
    await page.getByRole('button', { name: 'Create my studio' }).click();
    await page.getByRole('alert').filter({ hasText: 'Simulated submission received' }).waitFor();
    assert.equal(submitted.credential, 'simulated-google-credential');
    assert.equal(submitted.studio, 'Google Studio');
    assert.equal(submitted.email, 'photographer@gmail.com');
    // Going back and forward preserves studio details and the Google identity.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByText('Continue as photographer@gmail.com with Google.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    assert.equal(await page.locator('input[name=studio]').inputValue(), 'Google Studio');
    await page.screenshot({ path: `${screenshots}/${width}-details.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // A new password signup follows the same two panels and validates credentials first.
    await page.goto(base + '/signup?as=photographer');
    await page.locator('input[name=email]').fill('email@example.com');
    await page.locator('input[name=password]').fill('short');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Password must be at least 8' }).waitFor();
    await page.locator('input[name=password]').fill('password-test-123');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.locator('input[name=name]').fill('Password Photographer');
    await page.locator('input[name=studio]').fill('Password Studio');
    await page.getByRole('button', { name: 'Create my studio' }).click();
    await page.getByRole('alert').filter({ hasText: 'Simulated submission received' }).waitFor();
    assert.equal(submitted.credential, undefined);
    assert.equal(submitted.password, 'password-test-123');
    // Hosts and guests authenticate before their private, role-specific key step.
    await page.unroute('**/api/signup');
    await page.route('**/api/signup', async (r) => {
      submitted = r.request().postDataJSON();
      viewerUser = { id: 71, role: 'client', name: submitted.name, email: submitted.email || 'photographer@gmail.com' };
      await r.fulfill({ status: 201, json: { ok: true, role: 'client' } });
    });
    await page.route('**/api/login', async (r) => {
      submitted = r.request().postDataJSON();
      viewerUser = { id: 71, role: 'client', name: 'Returning Viewer', email: submitted.email };
      await r.fulfill({ json: { ok: true, role: 'client' } });
    });
    let entered;
    await page.route('**/api/enter', async (r) => {
      entered = r.request().postDataJSON();
      await r.fulfill({ status: 403, json: { error: 'Test key rejected without granting access' } });
    });
    for (const role of ['client', 'guest']) {
      for (const method of ['google', 'password', 'returning']) {
        viewerUser = null;
        await page.goto(base + '/signup?as=' + role);
        await page.getByRole('heading', { name: 'Create your login' }).waitFor({ timeout: 5000 }).catch(async (error) => {
          await page.screenshot({ path: `${screenshots}/${width}-${role}-${method}-failure.png` });
          console.error({ width, role, method, url: page.url(), text: await page.locator('body').innerText(), errors });
          throw error;
        });
        assert.equal(await page.locator('input[name=key]').count(), 0);
        assert.ok(await page.locator('body').evaluate((el) => el.classList.contains('ob-page')));
        if (method === 'google') {
          await page.getByRole('button', { name: 'Continue with Google', exact: true }).click();
        } else {
          if (method === 'returning') await page.locator('[data-mode]').click();
          else await page.locator('input[name=name]').fill('New Viewer');
          await page.locator('input[name=email]').fill('viewer@example.com');
          await page.locator('input[name=password]').fill('password-test-123');
          await page.getByRole('button', { name: method === 'returning' ? 'Log in' : 'Create account & continue', exact: true }).click();
        }
        await page.getByRole('heading', { name: role === 'client' ? 'Open your gallery' : 'See the photos' }).waitFor();
        if (method !== 'returning') {
          assert.equal(submitted.role, role);
          assert.equal(submitted.gallery, true);
          assert.equal(submitted.studio, undefined);
          assert.equal(Boolean(submitted.credential), method === 'google');
        }
        assert.equal(await page.locator('input[name=password]').count(), 0);
        assert.equal(await page.locator('input[name=studio]').count(), 0);
        await page.locator('input[name=key]').fill('TEST-KEY1-2345');
        await page.getByRole('button', { name: role === 'client' ? 'Open my gallery' : 'Open the photos', exact: true }).click();
        await page.getByRole('alert').filter({ hasText: 'Test key rejected' }).waitFor();
        assert.equal(entered.role, role);
        assert.equal(entered.key, 'TEST-KEY1-2345');
        assert.equal(entered.email, undefined);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    // A failed logout keeps the signed-in screen; a successful one clears it.
    await page.route('**/api/client', (r) => r.fulfill({ json: { wedding: null, profile: null, access: [] } }));
    await page.route('**/api/logout', (r) => r.fulfill({ status: 500, json: { error: 'Simulated logout failure' } }));
    await page.goto(base + '/couple');
    await page.locator('[data-out]').click();
    await page.getByText('Could not log out. Please try again.', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/couple');
    await page.unroute('**/api/logout');
    await page.route('**/api/logout', async (r) => { viewerUser = null; await r.fulfill({ json: { ok: true } }); });
    await page.locator('[data-out]').click();
    await page.getByRole('heading', { name: /Store, share and deliver/ }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS: phone/desktop auth-first onboarding, consistent login frame, popup feedback, callback error, Google signup, preserved details, password signup; hosts and guests authenticate with Google, new email accounts and existing email accounts before private key entry (simulated SDK).');
} finally {
  await browser.close();
  server?.kill('SIGTERM');
}
