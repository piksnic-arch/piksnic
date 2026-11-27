import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { toolsRoute } from '../worker/index.js';

test('portfolio drafts persist per studio and reject access without a photographer', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(await readFile(new URL('../migrations/0024_portfolios.sql', import.meta.url), 'utf8'));
    const env = { DB: { prepare(sql) { const stmt = db.prepare(sql); return { bind(...args) { return { async first() { return stmt.get(...args) || null; }, async run() { return stmt.run(...args); } }; } }; } } };
    const helpers = { json: (v, status = 200) => Response.json(v, { status }), need: (ok, status, message) => { if (!ok) throw Object.assign(new Error(message), { status }); }, requirePhotographer: user => { if (!user || user.role !== 'photographer') throw Object.assign(new Error('Forbidden'), { status: 403 }); } };
    const run = (user, method, body) => toolsRoute(new Request('https://example.test/api/portfolio', { method, headers: { origin: 'https://example.test', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, user, '/portfolio', helpers);
    const one = { role: 'photographer', studio_id: 1 }, two = { role: 'photographer', studio_id: 2 };
    const legacy = { title:'Earlier studio', tagline:'Earlier headline', about:'Earlier about', contact:'', layout:'editorial', font:'classic', color:'#59433b', background:'#faf7f2', photos:['data:image/jpeg;base64,/9j/'] };
    db.prepare('INSERT INTO portfolios (studio_id, document) VALUES (?, ?)').run(1, JSON.stringify(legacy));
    assert.deepEqual((await (await run(one, 'GET')).json()).document, legacy, 'Existing draft is not modified when opened');
    const upgraded = (await (await run(one, 'PUT', legacy)).json()).document;
    assert.equal(upgraded.title, legacy.title); assert.deepEqual(upgraded.photos, legacy.photos); assert.equal(upgraded.layout, legacy.layout);
    const doc = { title: 'Test studio', tagline: 'A new story', about: 'Hello', contact: 'Contact', eyebrow: 'PHOTOGRAPHY & STORIES', about_heading: 'Our story', gallery_heading: 'Selected work', show_about: true, show_gallery: true, photo_adjust: [{x: 60, y: 40, zoom: 120}], section_order: ['about','gallery'], hero_align: 'right', hero_size: 110, layout: 'grid', font: 'modern', color: '#112233', background: '#ffffff', photos: ['data:image/jpeg;base64,/9j/'] };
    assert.equal((await run(one, 'PUT', doc)).status, 200);
    assert.deepEqual((await (await run(one, 'GET')).json()).document, doc);
    assert.equal((await (await run(two, 'GET')).json()).document, null);
    await assert.rejects(run(null, 'GET'), /Forbidden/);
    await assert.rejects(run({ role: 'client', studio_id: 1 }, 'GET'), /Forbidden/);
    for (const layout of ['truth','adventure','filmstrip','north','portrait','stories','floral','wedding','evora','masonry']) {
      const saved = await (await run(one, 'PUT', { ...doc, layout, show_about: false })).json();
      assert.equal(saved.document.layout, layout); assert.equal(saved.document.show_about, false);
    }
    const evil = { ...doc, photos: ['https://example.test/image.jpg', 'data:image/svg+xml;base64,PHN2Zz4='] };
    assert.deepEqual((await (await run(one, 'PUT', evil)).json()).document.photos, []);
  } finally { db.close(); }
});
