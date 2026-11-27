import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

test('release checks require no session, database or photo sweep', async () => {
  const response = await worker.fetch(new Request('https://piksnic.test/api/version'), new Proxy({}, { get() { throw Error('Version endpoint touched a binding'); } }), { waitUntil() { throw Error('Version endpoint started a photo sweep'); } });
  assert.equal(response.status, 200);
  assert.equal(typeof (await response.json()).release, 'string');
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('cdn-cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});
test('HTML overrides stale asset cache settings without changing authentication', async () => {
  const env = { ASSETS: { async fetch() { return new Response('<html></html>', { headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=86400' } }); } } };
  for (const route of ['/', '/studio/my-studio', '/p/existing-gallery']) {
    const response = await worker.fetch(new Request('https://piksnic.test' + route), env);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('cloudflare-cdn-cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  }
});
test('an outdated JS chunk receives an uncacheable 404, never a successful HTML shell', async () => {
  const env = { ASSETS: { async fetch() { return new Response('<html>SPA fallback</html>', { headers: { 'content-type': 'text/html' } }); } } };
  const response = await worker.fetch(new Request('https://piksnic.test/assets/old-release.js'), env);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('content-type'), 'text/plain');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('private API denials have no browser/CDN caching and never clear a session', async () => {
  const response = await worker.fetch(new Request('https://piksnic.test/api/quotations'), {});
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(response.headers.get('cdn-cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});
