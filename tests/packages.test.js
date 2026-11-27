import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';
import { addMonths } from '../worker/packages.js';

test('calendar months clamp correctly', () => {
  assert.equal(addMonths('2026-01-31T12:00:00.000Z', 1), '2026-02-28T12:00:00.000Z');
  assert.equal(addMonths('2027-11-30T12:00:00.000Z', 3), '2028-02-29T12:00:00.000Z');
});
test('one-time package lifecycle, tenant boundaries and expiry enforcement', async () => {
  const raw = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) raw.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  const DB = { prepare(sql) { const stmt = raw.prepare(sql); let args = []; return { bind(...v) { args = v; return this; }, async first() { return stmt.get(...args) || null; }, async all() { return { results: stmt.all(...args) }; }, async run() { return { meta: { changes: Number(stmt.run(...args).changes) } }; } }; }, async batch(stmts) { raw.exec('BEGIN'); try { const out = []; for (const s of stmts) out.push(await s.run()); raw.exec('COMMIT'); return out; } catch(e) { raw.exec('ROLLBACK'); throw e; } } };
  try {
    raw.exec(`INSERT INTO studios (id,name) VALUES (1,'Studio'),(2,'Other');
      INSERT INTO users (id,email,name,role,studio_id,password_hash,salt) VALUES (1,'owner@test.in','Owner','photographer',1,'x','x'),(2,'host@test.in','Host','client',NULL,'x','x'),(3,'guest@test.in','Guest','client',NULL,'x','x'),(4,'other@test.in','Other','photographer',2,'x','x');
      INSERT INTO weddings (id,studio_id,couple,gallery_token,guest_code,invite_token,gallery_on) VALUES (1,1,'Event','${'a'.repeat(24)}','CODE12','${'b'.repeat(32)}',1);
      INSERT INTO access_links (id,wedding_id,key,role,can_select) VALUES (1,1,'HOST12345678','client',1),(2,1,'GUEST1234567','guest',0);
      INSERT INTO access_grants (link_id,wedding_id,user_id) VALUES (1,1,2),(2,1,3);
      INSERT INTO photos (id,wedding_id,filename) VALUES (1,1,'first.jpg');
      INSERT INTO photo_blobs (photo_id,kind,data) VALUES (1,'thumb',X'010203');`);
    for (let id=1; id<=4; id++) raw.prepare("INSERT INTO sessions VALUES (?, ?, datetime('now','+1 day'))").run(createHash('sha256').update('user'+id).digest('hex'), id);
    const req = (path, user=1, method='GET', data) => worker.fetch(new Request('https://piksnic.test/api'+path, { method, headers: { cookie:'sid=user'+user, origin:'https://piksnic.test', 'content-type':'application/json' }, ...(data ? { body:JSON.stringify(data) } : {}) }), { DB });
    const offer = { name:'Event package',photo_limit:2,months:3,amount:5000 };
    assert.equal((await req('/weddings/1/package',4,'PUT',offer)).status,403);
    assert.equal((await req('/weddings/1/package',1,'PUT',{...offer,months:0})).status,400);
    assert.equal((await req('/weddings/1/package',1,'PUT',offer)).status,200);
    assert.equal((await req('/gallery/'+'a'.repeat(24),2).then(r=>r.json())).photos.length,0);
    assert.equal((await req('/photos/1/thumb',2)).status,403);
    assert.equal((await req('/photos/1/thumb',1)).status,200);
    const upload = async () => {
      const form = new FormData();
      for (const [key, file] of [['full', '../public/demo/wedding-joke.jpg'], ['thumb', '../public/demo/t/wedding-joke.jpg']]) form.append(key, new Blob([readFileSync(new URL(file, import.meta.url))], {type:'image/jpeg'}), 'photo.jpg');
      return worker.fetch(new Request('https://piksnic.test/api/weddings/1/photos', {method:'POST',headers:{cookie:'sid=user1',origin:'https://piksnic.test'},body:form}), {DB});
    };
    assert.equal((await upload()).status,403);
    assert.equal((await req('/weddings/1/package/request',3,'POST',{reference:'guest'})).status,403);
    assert.equal((await req('/weddings/1/package/request',2,'POST',{reference:'UPI-123'})).status,200);
    let p = await req('/weddings/1/package',2).then(r=>r.json());
    assert.equal(p.active,false);
    assert.equal((await req('/weddings/1/package/confirm',2,'POST',{payment_id:p.pending.id})).status,403);
    let active = await req('/weddings/1/package/confirm',1,'POST',{payment_id:p.pending.id}).then(r=>r.json());
    assert.equal(active.active,true);
    assert.equal((await req('/weddings/1/package/confirm',1,'POST',{payment_id:p.pending.id}).then(r=>r.json())).expires_at,active.expires_at);
    assert.equal((await req('/gallery/'+'a'.repeat(24),2).then(r=>r.json())).photos.length,1);
    assert.equal((await upload()).status,201);
    assert.equal((await upload()).status,403);
    await req('/weddings/1/package/request',2,'POST',{reference:'early extension'});
    p = await req('/weddings/1/package',2).then(r=>r.json());
    const extended = await req('/weddings/1/package/confirm',1,'POST',{payment_id:p.pending.id}).then(r=>r.json());
    assert.equal(extended.expires_at,addMonths(active.expires_at,3));
    raw.exec("UPDATE event_packages SET expires_at='2020-01-01T00:00:00.000Z'");
    for (const user of [2,3]) {
      assert.equal((await req('/photos/1/thumb',user)).status,403);
      assert.equal((await req('/gallery/'+'a'.repeat(24),user).then(r=>r.json())).photos.length,0);
    }
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM photos').get().n,2);
    assert.equal((await req('/photos/1/thumb',1)).status,200);
    await req('/weddings/1/package/request',2,'POST',{reference:'restore'});
    p = await req('/weddings/1/package',2).then(r=>r.json());
    active = await req('/weddings/1/package/confirm',1,'POST',{payment_id:p.pending.id}).then(r=>r.json());
    assert.equal(active.active,true);
    assert.equal((await req('/photos/1/thumb',2)).status,200);
  } finally { raw.close(); }
});
