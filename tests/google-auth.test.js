import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker, { verifyGoogleToken } from '../worker/index.js';

const clientId = 'test-client.apps.googleusercontent.com', nonce = 'test-nonce';
const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'test-key' };
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
async function token(overrides = {}, header = {}) {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: 'RS256', kid: 'test-key', ...header })}.${b64({ iss: 'https://accounts.google.com', aud: clientId, sub: 'google-new', email: 'new@gmail.com', email_verified: true, name: 'New Photographer', nonce, iat: now, exp: now + 3600, ...overrides })}`;
  return data + '.' + Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(data))).toString('base64url');
}
function database() {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).sort()) db.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  return { raw: db, async batch(statements) {
    db.exec('BEGIN');
    try { const results = []; for (const statement of statements) results.push(await statement.run()); db.exec('COMMIT'); return results; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }, prepare(sql) {
    const stmt = db.prepare(sql); let args = [];
    return { bind(...v) { args = v; return this; }, async first() { return stmt.get(...args) || null; }, async run() { const r = stmt.run(...args); return { meta: { changes: Number(r.changes) } }; }, async all() { return { results: stmt.all(...args) }; } };
  } };
}
const request = (path, data, { origin = 'https://piksnic.test', cookie = `google_nonce=${nonce}` } = {}) => new Request('https://piksnic.test/api' + path, { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie }, body: JSON.stringify(data) });

test('Google authentication and existing password flows', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, 'https://www.googleapis.com/oauth2/v3/certs');
    return Response.json({ keys: [jwk] }, { headers: { 'cache-control': 'max-age=3600' } });
  };
  const DB = database(), env = { DB, GOOGLE_CLIENT_ID: clientId };
  t.after(() => { globalThis.fetch = originalFetch; DB.raw.close(); });
  await t.test('HTML and SPA fallback preserve Google popup communication', async () => {
    for (const path of ['/', '/signup']) {
      const response = await worker.fetch(new Request('https://piksnic.test' + path), {
        ASSETS: { fetch: async (req) => new URL(req.url).pathname === '/' ? new Response('<html>Login</html>', { headers: { 'content-type': 'text/html', 'cross-origin-opener-policy': 'same-origin' } }) : new Response('', { status: 404 }) },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(await response.text(), '<html>Login</html>');
    }
  });
  await t.test('valid signature accepted; invalid claims and tampering rejected', async () => {
    assert.equal((await verifyGoogleToken(await token(), clientId, nonce)).sub, 'google-new');
    for (const claims of [{ aud: 'attacker' }, { iss: 'https://evil.test' }, { exp: 0 }, { iat: 9999999999 }, { email_verified: false }, { nonce: 'wrong' }, { sub: '' }, { nbf: 9999999999 }]) {
      await assert.rejects(verifyGoogleToken(await token(claims), clientId, nonce));
    }
    await assert.rejects(verifyGoogleToken(await token({}, { alg: 'none' }), clientId, nonce));
    const valid = await token();
    const parts = valid.split('.'); parts[1] = b64({ ...JSON.parse(Buffer.from(parts[1], 'base64url')), email: 'victim@gmail.com' });
    await assert.rejects(verifyGoogleToken(parts.join('.'), clientId, nonce));
    await assert.rejects(verifyGoogleToken(valid, clientId, null));
  });
  await t.test('config is uncached; missing configuration and CSRF are rejected', async () => {
    const config = await worker.fetch(new Request('https://piksnic.test/api/auth/google/config'), env);
    assert.equal(config.headers.get('cache-control'), 'private, no-store, max-age=0');
    assert.equal(config.headers.get('cdn-cache-control'), 'no-store');
    assert.match(config.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
    assert.equal((await config.json()).client_id, clientId);
    assert.equal((await worker.fetch(request('/auth/google', { credential: await token() }), { DB, GOOGLE_CLIENT_ID: '' })).status, 503);
    assert.equal((await worker.fetch(request('/auth/google', { credential: await token() }, { origin: 'https://evil.test' }), env)).status, 403);
    assert.equal((await worker.fetch(request('/auth/google', { credential: await token() }, { cookie: '' }), env)).status, 401);
  });
  await t.test('published sites retain the public client ID without local wrangler vars', async () => {
    const publishedClient = '225224530561-bbk8vrq7hk4ns4ggli52j6fem1eg6ci4.apps.googleusercontent.com';
    const config = await worker.fetch(new Request('https://piksnic.test/api/auth/google/config'), { DB });
    assert.equal((await config.json()).client_id, publishedClient);
    const result = await worker.fetch(request('/auth/google', { credential: await token({ aud: publishedClient }) }), { DB });
    assert.equal(result.status, 200);
    assert.equal((await result.json()).signup_required, true);
    const disabled = await worker.fetch(new Request('https://piksnic.test/api/auth/google/config'), { DB, GOOGLE_CLIENT_ID: '' });
    assert.equal((await disabled.json()).client_id, '');
    assert.equal((await worker.fetch(request('/auth/google', { credential: await token() }), { DB })).status, 401);
  });
  await t.test('new Google user completes studio onboarding without a password; session works', async () => {
    const credential = await token();
    const first = await worker.fetch(request('/auth/google', { credential }), env);
    assert.equal((await first.json()).signup_required, true);
    const created = await worker.fetch(request('/signup', { credential, role: 'photographer', name: 'New Photographer', studio: 'My Studio', email: 'attacker@example.com' }), env);
    assert.equal(created.status, 201);
    assert.match(created.headers.get('set-cookie'), /sid=.*HttpOnly; Secure/);
    assert.ok(created.headers.getSetCookie().some((c) => c.startsWith('google_nonce=;') && c.includes('Max-Age=0')));
    const user = DB.raw.prepare('SELECT * FROM users WHERE google_sub = ?').get('google-new');
    assert.equal(user.email, 'new@gmail.com'); assert.ok(user.studio_id);
    const me = await worker.fetch(new Request('https://piksnic.test/api/me', { headers: { cookie: created.headers.get('set-cookie').split(';')[0] } }), env);
    assert.equal((await me.json()).user.id, user.id);
    const returning = await worker.fetch(request('/auth/google', { credential: await token({ email: 'changed@gmail.com' }) }), env);
    assert.equal(returning.status, 200);
    assert.equal((await returning.json()).role, 'photographer');
    assert.ok(returning.headers.get('set-cookie').includes('google_nonce='));
    assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
  });
  await t.test('Gmail legacy login links once and existing password still works', async () => {
    const data = { name: 'Legacy', studio: 'Legacy Studio', email: 'legacy@gmail.com', password: 'password-test-123' };
    assert.equal((await worker.fetch(request('/signup', data), env)).status, 201);
    const google = await worker.fetch(request('/auth/google', { credential: await token({ sub: 'google-legacy', email: data.email }) }), env);
    assert.equal(google.status, 200);
    assert.equal(DB.raw.prepare('SELECT google_sub FROM users WHERE email = ?').get(data.email).google_sub, 'google-legacy');
    assert.equal((await worker.fetch(request('/login', data), env)).status, 200);
    assert.equal((await worker.fetch(request('/login', { ...data, password: 'wrong' }), env)).status, 401);
    assert.equal((await worker.fetch(request('/auth/google', { credential: await token({ sub: 'different-google', email: data.email }) }), env)).status, 409);
  });
  await t.test('non-Google-hosted legacy emails cannot be silently taken over', async () => {
    const data = { name: 'Client', event_name: 'Wedding', role: 'client', email: 'client@example.com', password: 'password-test-123' };
    assert.equal((await worker.fetch(request('/signup', data), env)).status, 201);
    assert.equal((await worker.fetch(request('/auth/google', { credential: await token({ sub: 'external-account', email: data.email }) }), env)).status, 409);
    assert.equal(DB.raw.prepare('SELECT google_sub FROM users WHERE email = ?').get(data.email).google_sub, null);
    const linked = await worker.fetch(request('/auth/google', { credential: await token({ sub: 'workspace-account', email: data.email, hd: 'example.com' }) }), env);
    assert.equal(linked.status, 200); assert.equal((await linked.json()).role, 'client');
  });
  await t.test('password signup/login and logout reject cross-site and non-JSON requests', async () => {
    for (const path of ['/signup', '/login', '/logout']) {
      assert.equal((await worker.fetch(request(path, {}, { origin: 'https://evil.test' }), env)).status, 403);
      const noOrigin = request(path, {}); noOrigin.headers.delete('origin');
      assert.equal((await worker.fetch(noOrigin, env)).status, 403);
      if (path !== '/logout') {
        const plain = request(path, {}); plain.headers.set('content-type', 'text/plain');
        assert.equal((await worker.fetch(plain, env)).status, 403);
      }
    }
  });
  await t.test('all roles return with Google or password; session expiry, logout and studio boundaries hold', async () => {
    const read = (path, cookie = '') => worker.fetch(new Request('https://piksnic.test/api' + path, { headers: { cookie } }), env);
    for (const role of ['photographer', 'client', 'guest']) {
      for (const method of ['google', 'password']) {
        const email = `audit-${role}-${method}@gmail.com`, sub = `audit-${role}-${method}`;
        const data = { role, gallery: role !== 'photographer', name: 'Audit ' + role, studio: 'Audit Studio', email, password: 'password-test-123' };
        const created = await worker.fetch(request('/signup', { ...data, ...(method === 'google' ? { credential: await token({ email, sub }) } : {}) }), env);
        assert.equal(created.status, 201);
        const originalCookie = created.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
        const returning = method === 'google' ? await worker.fetch(request('/auth/google', { credential: await token({ email, sub }) }), env) : await worker.fetch(request('/login', data), env);
        assert.equal(returning.status, 200);
        const cookie = returning.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
        assert.notEqual(cookie, originalCookie);
        const user = (await (await read('/me', cookie)).json()).user;
        assert.equal(user.email, email);
        assert.equal(user.role, role === 'photographer' ? 'photographer' : 'client');
        assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM users WHERE email = ?').get(email).n, 1);
        assert.equal((await read('/overview', cookie)).status, role === 'photographer' ? 200 : 403);
        const logout = await worker.fetch(new Request('https://piksnic.test/api/logout', { method: 'POST', headers: { origin: 'https://piksnic.test', cookie } }), env);
        assert.equal(logout.status, 200);
        assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
        assert.equal((await (await read('/me', cookie)).json()).user, null);
        const originalToken = originalCookie.slice(4);
        const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(originalToken))).toString('hex');
        DB.raw.prepare("UPDATE sessions SET expires_at = '2000-01-01 00:00:00' WHERE token_hash = ?").run(hash);
        assert.equal((await (await read('/me', originalCookie)).json()).user, null);
      }
    }
  });
  await t.test('host and guest accounts authenticate before role-specific keys; grants stay private', async () => {
    const gallery = 'abc123abc123abc123abc123';
    const w = DB.raw.prepare("INSERT INTO weddings (studio_id, couple, invite_token, guest_code, gallery_token, gallery_on) VALUES (1, 'Private event', 'test-invite-unique', 'AUTH01', ?, 1) RETURNING id").get(gallery);
    const hostKey = 'HOST12345678', guestKey = 'GUEST1234567';
    const hostLink = DB.raw.prepare("INSERT INTO access_links (wedding_id, key, role, can_select) VALUES (?, ?, 'client', 1) RETURNING id").get(w.id, hostKey);
    const guestLink = DB.raw.prepare("INSERT INTO access_links (wedding_id, key, role, can_select, max_uses) VALUES (?, ?, 'guest', 0, 1) RETURNING id").get(w.id, guestKey);
    const read = (path, cookie = '') => worker.fetch(new Request('https://piksnic.test/api' + path, { headers: { cookie } }), env);
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: guestKey }), env)).status, 401);
    const guest = await worker.fetch(request('/signup', { role: 'guest', gallery: true, name: 'Google Guest', credential: await token({ sub: 'guest-google', email: 'guest@gmail.com' }) }), env);
    assert.equal(guest.status, 201);
    const guestCookie = guest.headers.get('set-cookie').split(';')[0];
    const guestUser = (await (await read('/me', guestCookie)).json()).user;
    assert.equal(guestUser.role, 'client');
    assert.equal(guestUser.studio_id, null);
    assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM client_profiles WHERE user_id = ?').get(guestUser.id).n, 0);
    assert.equal((await read('/gallery/' + gallery, guestCookie)).status, 403);
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: hostKey }, { cookie: guestCookie }), env)).status, 403);
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: guestKey }, { cookie: guestCookie, origin: 'https://evil.test' }), env)).status, 403);
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: guestKey, email: 'forged@example.com' }, { cookie: guestCookie }), env)).status, 201);
    assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM access_grants WHERE link_id = ? AND user_id = ?').get(guestLink.id, guestUser.id).n, 1);
    assert.equal(DB.raw.prepare('SELECT client_user_id FROM weddings WHERE id = ?').get(w.id).client_user_id, null);
    const guestGallery = await read('/gallery/' + gallery, guestCookie);
    assert.equal(guestGallery.status, 200); assert.equal((await guestGallery.json()).client, false);
    assert.equal((await worker.fetch(request('/gallery/' + gallery + '/picks', { ids: [1] }, { cookie: guestCookie }), env)).status, 403);
    // Re-entry does not spend another use, and a later login restores access without a browser visitor cookie.
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: guestKey }, { cookie: guestCookie }), env)).status, 201);
    const returning = await worker.fetch(request('/auth/google', { credential: await token({ sub: 'guest-google', email: 'guest@gmail.com' }) }), env);
    assert.equal(returning.status, 200);
    const nextCookie = returning.headers.get('set-cookie').split(';')[0];
    assert.equal((await read('/gallery/' + gallery, nextCookie)).status, 200);
    const host = await worker.fetch(request('/signup', { role: 'client', gallery: true, name: 'Email Host', email: 'host@example.com', password: 'password-test-123' }), env);
    assert.equal(host.status, 201);
    const hostCookie = host.headers.get('set-cookie').split(';')[0];
    assert.equal((await worker.fetch(request('/enter', { role: 'client', key: guestKey }, { cookie: hostCookie }), env)).status, 403);
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: guestKey }, { cookie: hostCookie }), env)).status, 403);
    assert.equal((await worker.fetch(request('/enter', { role: 'client', key: hostKey }, { cookie: hostCookie }), env)).status, 201);
    assert.equal((await (await read('/gallery/' + gallery, hostCookie)).json()).client, true);
    // A legacy visitor cookie cannot bypass sign-in or lend host access to another signed-in guest.
    const legacyToken = 'a'.repeat(48);
    const legacyHash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(legacyToken))).toString('hex');
    DB.raw.prepare("INSERT INTO access_visitors (link_id, wedding_id, role, name, email, token_hash) VALUES (?, ?, 'client', 'Legacy host', 'legacy-host@example.com', ?)").run(hostLink.id, w.id, legacyHash);
    assert.equal((await read('/gallery/' + gallery, 'axs=' + legacyToken)).status, 401);
    assert.equal((await (await read('/gallery/' + gallery, nextCookie + '; axs=' + legacyToken)).json()).client, false);
    DB.raw.prepare("UPDATE access_links SET expires_on = '2000-01-01' WHERE id = ?").run(guestLink.id);
    assert.equal((await read('/gallery/' + gallery, nextCookie)).status, 403);
    DB.raw.prepare("UPDATE access_links SET expires_on = '', revoked_at = datetime('now') WHERE id = ?").run(guestLink.id);
    assert.equal((await read('/gallery/' + gallery, nextCookie)).status, 403);
    DB.raw.prepare('UPDATE access_links SET revoked_at = NULL WHERE id = ?').run(guestLink.id);
    DB.raw.prepare("UPDATE access_grants SET revoked_at = datetime('now') WHERE link_id = ? AND user_id = ?").run(guestLink.id, guestUser.id);
    assert.equal((await read('/gallery/' + gallery, nextCookie)).status, 403);
    assert.equal((await worker.fetch(request('/enter', { role: 'guest', key: guestKey }, { cookie: nextCookie }), env)).status, 403);
    assert.equal((await worker.fetch(request('/login', { email: 'host@example.com', password: 'password-test-123' }), env)).status, 200);
  });
});
