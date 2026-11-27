// Isolated API audit. No application imports, restarts, production calls or DB writes.
// Run: node tests/audit-features.mjs (server must already listen on 127.0.0.1:5179).
import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from '/opt/mind-playwright/node_modules/playwright/index.mjs';
const BASE = 'http://127.0.0.1:5179';
const ROOT = new URL('../', import.meta.url);
const OUT = `${process.env.HOME}/.cache/e2e/full-audit/features.json`;
const RUN = `features-${Date.now()}-${process.pid}`;
const password = 'Local-audit-only-42!';
const results = [], requests = [];
let browser;
const client = () => ({ cookies: new Map() });
const owner = client(), other = client(), host = client(), guest = client(), anonymous = client();
async function call(c, path, method = 'GET', data) {
  assert(path.startsWith('/api/'));
  const headers = { Origin: BASE, Cookie: [...c.cookies].map(([k,v]) => `${k}=${v}`).join('; ') };
  let body;
  if (data instanceof FormData) body = data;
  else if (data !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(data); }
  const r = await fetch(BASE + path, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(30000) });
  for (const s of r.headers.getSetCookie()) { const pair = s.split(';')[0], i = pair.indexOf('='); c.cookies.set(pair.slice(0,i), pair.slice(i+1)); }
  const bytes = Buffer.from(await r.arrayBuffer());
  let json; try { json = JSON.parse(bytes.toString()); } catch {}
  requests.push({ method, path, status: r.status });
  return { status: r.status, json, bytes, headers: r.headers };
}
const good = (r, expected = 200) => { assert.equal(r.status, expected, `HTTP ${r.status}: ${JSON.stringify(r.json)}`); return r.json; };
const denied = r => assert([401,403,404].includes(r.status), `Expected denial, received ${r.status}`);
const hash = b => createHash('sha256').update(b).digest('hex');
async function save() {
  await mkdir(new URL('.', `file://${OUT}`).pathname, { recursive: true });
  await writeFile(OUT, JSON.stringify({ run: RUN, base: BASE, generated_at: new Date().toISOString(), summary: Object.fromEntries(['pass','fail','blocked'].map(s => [s, results.filter(r=>r.status===s).length])), results, requests, limitations: ['Local isolated server only; no production requests.', 'No remote S3 configuration: remote bucket persistence/privacy not tested.', 'Face vector matching tests are synthetic unless explicitly marked browser detection.', 'No external payment flow exists or was attempted.'] }, null, 2));
}
async function test(name, fn) {
  const start = requests.length;
  try { const detail = await fn(); results.push({ name, status: 'pass', detail, apis: requests.slice(start) }); console.log(`PASS ${name}`); }
  catch(e) { results.push({ name, status: 'fail', error: e.message, apis: requests.slice(start) }); console.log(`FAIL ${name}: ${e.message}`); }
  await save();
}
async function signup(c, role, suffix) {
  return good(await call(c, '/api/signup', 'POST', { role, gallery: role !== 'photographer', name: `Audit ${suffix}`, studio: `Audit ${RUN}-${suffix}`, email: `${RUN}-${suffix}@test.local`, password }), 201);
}
const vector = value => Buffer.from(new Float32Array(128).fill(value).buffer).toString('base64');
const full = await readFile(new URL('public/demo/wedding-joke.jpg', ROOT));
const thumb = await readFile(new URL('public/demo/t/wedding-joke.jpg', ROOT));
function photoForm(faces = [], f = full, t = thumb, filename = 'audit-real.jpg', event) {
  const form = new FormData();
  form.set('full', new Blob([f], {type:'image/jpeg'}), filename);
  form.set('thumb', new Blob([t], {type:'image/jpeg'}), filename);
  form.set('filename', filename); form.set('width','1600'); form.set('height','893'); form.set('faces',JSON.stringify(faces));
  if (event) form.set('event_id', String(event));
  return form;
}
let wid, wid2, event, task, crew, calendar, pid, pid2, badPid, token, code, code2, hostLink, guestLink, rotatedGuestKey;
await test('photographer signup and initial dashboard', async () => {
  await signup(owner, 'photographer', 'owner');
  const me = good(await call(owner,'/api/me')); assert.equal(me.user.role,'photographer');
  const ov = good(await call(owner,'/api/overview')); assert.deepEqual(ov.weddings,[]);
  await signup(other, 'photographer', 'other');
});
await test('project create read update and dashboard', async () => {
  wid = good(await call(owner,'/api/weddings','POST',{couple:RUN,start_date:'2026-12-10',end_date:'2026-12-11',kind:'Wedding'}),201).id;
  wid2 = good(await call(owner,'/api/weddings','POST',{couple:RUN+' second'}),201).id;
  good(await call(owner,`/api/weddings/${wid}`,'PATCH',{city:'Pune',venue:'Audit venue',status:'booked'}));
  const detail = good(await call(owner,`/api/weddings/${wid}`)); assert.equal(detail.wedding.city,'Pune'); token=detail.wedding.gallery_token; code=detail.wedding.guest_code;
  code2=good(await call(owner,`/api/weddings/${wid2}`)).wedding.guest_code;
  assert.equal(good(await call(owner,'/api/overview')).weddings.length,2);
});
await test('calendar CRUD with persisted completion', async () => {
  calendar=good(await call(owner,'/api/calendar','POST',{title:'Audit calendar',date:'2026-12-10',kind:'reminder',wedding_id:wid}),201).id;
  good(await call(owner,`/api/calendar/${calendar}`,'PATCH',{done:true}));
  assert.equal(good(await call(owner,'/api/overview')).items.find(x=>x.id===calendar).done,1);
  good(await call(owner,`/api/calendar/${calendar}`,'DELETE'));
  assert(!good(await call(owner,'/api/overview')).items.some(x=>x.id===calendar));
});
await test('team CRUD and event assignment', async () => {
  crew=good(await call(owner,'/api/crew','POST',{name:'Audit crew',role:'Editor'}),201).id;
  good(await call(owner,`/api/crew/${crew}`,'PATCH',{name:'Audit crew updated',active:true}));
  event=good(await call(owner,`/api/weddings/${wid}/events`,'POST',{name:'Ceremony',date:'2026-12-10',crew:[crew]}),201).id;
  good(await call(owner,`/api/events/${event}`,'PATCH',{venue:'Updated venue'}));
  const d=good(await call(owner,`/api/weddings/${wid}`)); assert.equal(d.events.find(x=>x.id===event).venue,'Updated venue'); assert(d.crew.some(x=>x.id===crew&&x.name==='Audit crew updated'));
});
await test('task create update persisted and delete', async () => {
  task=good(await call(owner,`/api/weddings/${wid}/tasks`,'POST',{title:'Audit editing',crew_id:crew,due_date:'2026-12-12'}),201).id;
  good(await call(owner,`/api/tasks/${task}`,'PATCH',{status:'done',title:'Audit completed'}));
  assert.equal(good(await call(owner,`/api/weddings/${wid}`)).tasks.find(x=>x.id===task).status,'done');
  good(await call(owner,`/api/tasks/${task}`,'DELETE'));
  assert(!good(await call(owner,`/api/weddings/${wid}`)).tasks.some(x=>x.id===task));
});
await test('studio settings and account update validation', async () => {
  good(await call(owner,'/api/studio','PATCH',{name:'Audit renamed',city:'Pune',guest_search:true,guest_download:true}));
  assert.equal(good(await call(owner,'/api/overview')).studio.name,'Audit renamed');
  assert.equal((await call(owner,'/api/studio','PATCH',{email:'invalid'})).status,400);
  good(await call(owner,'/api/account','PATCH',{name:'Audit renamed owner',email:`${RUN}-owner@test.local`,phone:'1234567890'}));
  assert.equal(good(await call(owner,'/api/me')).user.name,'Audit renamed owner');
});
await test('password change logout login and persistence', async () => {
  assert.equal((await call(owner,'/api/account/password','POST',{current:'wrong',password:'New-local-audit-42!'})).status,400);
  good(await call(owner,'/api/account/password','POST',{current:password,password:'New-local-audit-42!'}));
  good(await call(owner,'/api/logout','POST'));
  assert.equal((await call(owner,'/api/overview')).status,401);
  assert.equal((await call(owner,'/api/login','POST',{email:`${RUN}-owner@test.local`,password})).status,401);
  good(await call(owner,'/api/login','POST',{email:`${RUN}-owner@test.local`,password:'New-local-audit-42!'}));
  assert.equal(good(await call(owner,`/api/weddings/${wid}`)).wedding.city,'Pune');
});
await test('gallery design and settings round trip', async () => {
  const settings={gallery_title:'Audit Gallery',gallery_subtitle:'Local only',gallery_style:'noir',gallery_cover:'split',gallery_font:'classic',gallery_size:'large',gallery_gap:'tight',gallery_layout:'editorial',gallery_corner:'soft',gallery_on:true,gallery_download:true,wm_size:22,wm_opacity:80,wm_pos:'tl',wm_x:25,wm_y:30,wm_color:'#abcdef'};
  good(await call(owner,`/api/weddings/${wid}`,'PATCH',settings));
  const w=good(await call(owner,`/api/weddings/${wid}`)).wedding;
  for(const [k,v] of Object.entries(settings)) assert.equal(w[k],typeof v==='boolean'?+v:v,k);
  const g=good(await call(owner,`/api/gallery/${token}`)); assert.equal(g.layout,'editorial'); assert.equal(g.title,'Audit Gallery');
});
await test('real JPEG uploads and original thumb byte integrity', async () => {
  pid=good(await call(owner,`/api/weddings/${wid}/photos`,'POST',photoForm([vector(0)],full,thumb,'audit-match.jpg',event)),201).id;
  pid2=good(await call(owner,`/api/weddings/${wid}/photos`,'POST',photoForm([vector(1)])),201).id;
  good(await call(owner,`/api/weddings/${wid2}/photos`,'POST',photoForm([vector(0)])),201);
  for(const [kind,expected] of [['full',full],['thumb',thumb]]) {
    const r=await call(owner,`/api/photos/${pid}/${kind}`); good(r); assert.equal(hash(r.bytes),hash(expected)); assert.match(r.headers.get('content-type'),/image\/jpeg/);
  }
  assert(good(await call(owner,'/api/photos')).some(x=>x.id===pid));
});
await test('D1 fallback and exact storage counts', async () => {
  const s=good(await call(owner,'/api/storage')); const w=s.weddings.find(x=>x.id===wid);
  assert.equal(w.photos,2); assert.equal(w.bytes,2*(full.length+thumb.length)); assert.equal(w.thumb_bytes,2*thumb.length);
  assert(process.env.AUDIT_STATE, 'Set AUDIT_STATE to the isolated server’s --persist-to directory');
  const dir=`${process.env.AUDIT_STATE}/v3/d1/miniflare-D1DatabaseObject`;
  const files=await readdir(dir); const db=new DatabaseSync(`${dir}/${files.find(x=>x.endsWith('.sqlite')&&x!=='metadata.sqlite')}`,{readOnly:true});
  try { const row=db.prepare('SELECT blob_key FROM photos WHERE id=?').get(pid); assert.equal(row.blob_key,''); assert.equal(db.prepare('SELECT COUNT(*) n FROM photo_blobs WHERE photo_id=?').get(pid).n,2); } finally { db.close(); }
  return { backend:'D1 photo_blobs; remote bucket unconfigured', bytes:w.bytes };
});
await test('missing and oversized uploads rejected', async () => {
  assert.equal((await call(owner,`/api/weddings/${wid}/photos`,'POST',new FormData())).status,400);
  assert.equal((await call(owner,`/api/weddings/${wid}/photos`,'POST',photoForm([],Buffer.alloc(1900001)))).status,413);
});
await test('non-image disguised as JPEG rejected', async () => {
  const r=await call(owner,`/api/weddings/${wid}/photos`,'POST',photoForm([],Buffer.from('not an image'),Buffer.from('bad thumbnail'),'bad.jpg'));
  if(r.status===201) badPid=r.json.id;
  assert.equal(r.status,400,'Invalid image bytes should be rejected, not stored as image/jpeg');
});
await test('malformed face descriptor upload rejected without quota leak', async () => {
  const before=good(await call(owner,'/api/storage'));
  const r=await call(owner,`/api/weddings/${wid}/photos`,'POST',photoForm(['invalid'])); assert.equal(r.status,400);
  const after=good(await call(owner,'/api/storage')); assert.equal(after.uploads_used,before.uploads_used);
});
await test('other photographer cannot read mutate or delete owned resources', async () => {
  for(const [path,method,data] of [[`/api/weddings/${wid}`,'GET'],[`/api/weddings/${wid}`,'PATCH',{couple:'intrusion'}],[`/api/weddings/${wid}`,'DELETE'],[`/api/photos/${pid}/full`,'GET'],[`/api/photos/${pid}`,'DELETE'],[`/api/events/${event}`,'PATCH',{name:'intrusion'}],[`/api/crew/${crew}`,'DELETE'],[`/api/weddings/${wid}/access`,'GET']]) denied(await call(other,path,method,data));
  assert.equal(good(await call(owner,`/api/weddings/${wid}`)).wedding.couple,RUN);
  denied(await call(anonymous,`/api/photos/${pid}/full`)); denied(await call(anonymous,`/api/gallery/${token}`));
});
await test('host guest signup then role-specific key entry', async () => {
  await signup(host,'client','host'); await signup(guest,'guest','guest');
  denied(await call(host,`/api/gallery/${token}`));
  const links=good(await call(owner,`/api/weddings/${wid}/access`)).links;
  hostLink=links.find(x=>x.role==='client'); guestLink=links.find(x=>x.role==='guest');
  denied(await call(anonymous,'/api/enter','POST',{role:'guest',key:guestLink.key}));
  denied(await call(guest,'/api/enter','POST',{role:'guest',key:hostLink.key}));
  good(await call(host,'/api/enter','POST',{role:'client',key:hostLink.key}),201);
  good(await call(guest,'/api/enter','POST',{role:'guest',key:guestLink.key}),201);
  assert(good(await call(host,`/api/gallery/${token}`)).client);
  assert.equal(good(await call(guest,`/api/gallery/${token}`)).client,false);
});
await test('host selections submit lock reopen and saved picks', async () => {
  good(await call(host,`/api/gallery/${token}/picks`,'POST',{ids:[pid,pid2,pid]}));
  const g=good(await call(host,`/api/gallery/${token}`)); assert.equal(g.picks.length,2); assert.equal(g.picks_sent,true);
  assert.equal((await call(host,`/api/gallery/${token}/picks`,'POST',{ids:[pid]})).status,409);
  denied(await call(guest,`/api/gallery/${token}/picks`,'POST',{ids:[pid]}));
  good(await call(owner,`/api/weddings/${wid}/reopen-picks`,'POST'));
  assert.equal(good(await call(host,`/api/gallery/${token}`)).picks_sent,false);
  good(await call(host,`/api/picks/${pid}`,'POST',{picked:false}));
  good(await call(host,'/api/client/picks/submit','POST'));
});
await test('host download byte integrity and live permission changes', async () => {
  let r=await call(host,`/api/photos/${pid}/full?download=1`); good(r); assert.equal(hash(r.bytes),hash(full)); assert.match(r.headers.get('content-disposition'),/attachment/);
  good(await call(owner,`/api/access-links/${hostLink.id}`,'PATCH',{can_download:0}));
  assert.equal((await call(host,`/api/photos/${pid}/full?download=1`)).status,403);
  good(await call(host,`/api/photos/${pid}/thumb`));
  good(await call(owner,`/api/access-links/${hostLink.id}`,'PATCH',{can_download:1}));
});
await test('guest consent malformed nonfinite and synthetic vector matching isolation', async () => {
  good(await call(guest,`/api/g/${code}`));
  assert.equal((await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(0)})).status,400);
  assert.equal((await call(guest,`/api/g/${code}/search`,'POST',{descriptor:'invalid',consent:true})).status,400);
  assert.equal((await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(NaN),consent:true})).status,400);
  const found=good(await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(0),consent:true,name:'Audit guest'}));
  assert.deepEqual(found.photos.map(x=>x.id),[pid]);
  denied(await call(guest,`/api/g/${code2}`)); denied(await call(guest,`/api/g/${code2}/search`,'POST',{descriptor:vector(0),consent:true}));
  assert.equal((await call(host,`/api/g/${code}/me`)).status,404);
  good(await call(guest,`/api/photos/${pid}/full?download=1`));
  good(await call(guest,`/api/g/${code}/downloaded`,'POST',{count:1}));
  assert.equal(good(await call(owner,`/api/weddings/${wid}`)).guests.downloads,1);
});
await test('guest search permission revocation and face deletion', async () => {
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{can_search:0}));
  assert.equal((await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(0),consent:true})).status,403);
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{can_search:1}));
  good(await call(guest,`/api/g/${code}/me`,'DELETE'));
  assert.equal((await call(guest,`/api/g/${code}/me`)).status,404);
  assert.equal(good(await call(owner,`/api/weddings/${wid}`)).guests.guests,0);
});
await test('event-scoped gallery excludes photos outside section', async () => {
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[event]}));
  assert.deepEqual(good(await call(guest,`/api/gallery/${token}`)).photos.map(x=>x.id),[pid]);
  denied(await call(guest,`/api/photos/${pid2}/full`));
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[]}));
});
await test('restricted section face search must not return out-of-section photos', async () => {
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[event]}));
  const r=good(await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(1),consent:true}));
  // Restore access even when the boundary assertion fails, so later tests are independent.
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[]}));
  good(await call(guest,`/api/g/${code}/me`,'DELETE'));
  assert(!r.photos.some(x=>x.id===pid2),'Face search exposed a photo outside the access key section');
});
await test('restricted section must block matched out-of-section download', async () => {
  good(await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(1),consent:true}));
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[event]}));
  const r=await call(guest,`/api/photos/${pid2}/full?download=1`);
  good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[]}));
  good(await call(guest,`/api/g/${code}/me`,'DELETE'));
  assert.equal(r.status,403,'Matched photo must still obey section restrictions');
});
await test('guestMe filters existing matches when section scope tightens', async () => {
  good(await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(1),consent:true}));
  assert(good(await call(guest,`/api/g/${code}/me`)).photos.some(x=>x.id===pid2),'Unrestricted baseline must contain the existing match');
  try {
    good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[event]}));
    const me=good(await call(guest,`/api/g/${code}/me`));
    assert(!me.photos.some(x=>x.id===pid2),'guestMe exposed an old match after section scope tightened');
  } finally {
    good(await call(owner,`/api/access-links/${guestLink.id}`,'PATCH',{event_ids:[]}));
    good(await call(guest,`/api/g/${code}/me`,'DELETE'));
  }
});
await test('host section scope applies to legacy client photo list and picks', async () => {
  good(await call(owner,`/api/weddings/${wid}/reopen-picks`,'POST'));
  try {
    good(await call(owner,`/api/access-links/${hostLink.id}`,'PATCH',{event_ids:[event]}));
    const home=good(await call(host,'/api/client'));
    assert.deepEqual(home.photos.map(x=>x.id),[pid],'/api/client must filter out-of-section photos');
    const photos=good(await call(host,`/api/weddings/${wid}/photos`));
    assert.deepEqual(photos.map(x=>x.id),[pid],'Legacy project photo list must respect section scope');
    denied(await call(host,`/api/picks/${pid2}`,'POST',{picked:true}));
    good(await call(host,`/api/picks/${pid}`,'POST',{picked:true}));
  } finally {
    good(await call(owner,`/api/access-links/${hostLink.id}`,'PATCH',{event_ids:[]}));
  }
});
await test('face descriptors limited to eight people and deleted afterwards', async () => {
  for(let i=0;i<8;i++) assert.equal(good(await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(0),consent:true})).people,i+1);
  assert.equal((await call(guest,`/api/g/${code}/search`,'POST',{descriptor:vector(0),consent:true})).status,400);
  good(await call(guest,`/api/g/${code}/me`,'DELETE'));
  assert.equal((await call(guest,`/api/g/${code}/me`)).status,404);
});
await test('additional keys expiry max uses and individual grant revocation', async () => {
  const viewer=client(), viewer2=client(); await signup(viewer,'guest','limited1'); await signup(viewer2,'guest','limited2');
  const expired=good(await call(owner,`/api/weddings/${wid}/access`,'POST',{role:'guest',expires_on:'2020-01-01'}),201);
  denied(await call(viewer,'/api/enter','POST',{role:'guest',key:expired.key}));
  const limited=good(await call(owner,`/api/weddings/${wid}/access`,'POST',{role:'guest',max_uses:1}),201);
  good(await call(viewer,'/api/enter','POST',{role:'guest',key:limited.key}),201);
  denied(await call(viewer2,'/api/enter','POST',{role:'guest',key:limited.key}));
  good(await call(viewer,'/api/enter','POST',{role:'guest',key:limited.key}),201);
  const link=good(await call(owner,`/api/weddings/${wid}/access`)).links.find(x=>x.id===limited.id);
  assert.equal(link.people.length,1);
  good(await call(owner,`/api/access-grants/${link.people[0].id}`,'PATCH',{revoked:true}));
  denied(await call(viewer,`/api/gallery/${token}`));
});
await test('key regeneration removes old grants and old key', async () => {
  const next=good(await call(owner,`/api/weddings/${wid}/keys`,'POST',{role:'guest'}),201); assert.notEqual(next.key,guestLink.key); rotatedGuestKey=next.key;
  denied(await call(guest,`/api/gallery/${token}`));
  denied(await call(guest,'/api/enter','POST',{role:'guest',key:guestLink.key}));
  return 'New-key re-entry by the same account tested separately';
});
await test('regenerated key permits existing account to re-enter', async () => {
  const links=good(await call(owner,`/api/weddings/${wid}/access`)).links;
  const active=links.find(x=>x.role==='guest' && !x.revoked_at && x.status==='ok' && x.key===rotatedGuestKey);
  assert(active,'Latest access list must contain the active rotated guest key');
  good(await call(guest,'/api/enter','POST',{role:'guest',key:active.key}),201);
  good(await call(guest,`/api/gallery/${token}`));
});
await test('host key revoke immediately removes gallery and file access', async () => {
  good(await call(owner,`/api/access-links/${hostLink.id}`,'PATCH',{revoked:true}));
  denied(await call(host,`/api/gallery/${token}`)); denied(await call(host,`/api/photos/${pid}/full`)); denied(await call(host,'/api/client'));
});
await test('revoked host legacy project photo list denied', async () => {
  denied(await call(host,`/api/weddings/${wid}/photos`));
});
await test('revoked host legacy selection mutation denied', async () => {
  good(await call(owner,`/api/weddings/${wid}/reopen-picks`,'POST'));
  denied(await call(host,`/api/picks/${pid}`,'POST',{picked:false}));
});
await test('billing actual Free limits and disabled dev-plan endpoint', async () => {
  const s=good(await call(owner,'/api/storage')); assert.equal(s.plan,'free'); assert.equal(s.stored_limit,1000); assert.equal(s.upload_limit,1000); assert.equal(s.lifetime,true);
  assert.equal((await call(owner,'/api/dev/plan','POST',{kind:'start',plan:'pro',billing:'monthly'})).status,404);
  return { plan:s.plan, note:'No external payments; dev-plan mutation is unavailable on this server.' };
});
await test('browser detection on real demo JPEG and local pricing behavior', async () => {
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext();
  await context.route('**/*',route=>new URL(route.request().url()).origin===BASE?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(BASE); await page.waitForSelector('#pricing');
  const monthly=await page.locator('#pricing').innerText(); assert.match(monthly,/499/); assert.match(monthly,/1,000/);
  await page.locator('[data-bill="y"]').click(); assert.match(await page.locator('#pricing').innerText(),/3,299/);
  await page.locator('[data-bill="m"]').click(); assert.match(await page.locator('#pricing').innerText(),/499/);
  const paidButton=page.locator('#pricing .lx-card').first().locator('a').last();
  assert.match(await paidButton.getAttribute('href'),/signup/);
  const assets=await readdir(new URL('dist/assets/',ROOT)); const module=assets.find(x=>/^faces-.*\.js$/.test(x)); assert(module);
  const detections=await page.evaluate(async ({module})=>{
    const {preparePhoto}=await import(`/assets/${module}`);
    const r=await fetch('/demo/wedding-joke.jpg');
    const p=await preparePhoto(await r.blob());
    return {count:p.faces.length,width:p.width,height:p.height,fullBytes:p.full.size,thumbBytes:p.thumb.size};
  },{module});
  assert(detections.count>0,'Face model detected no faces in demo JPEG');
  await page.goto(BASE+'/signup?as=photographer'); await page.waitForSelector('form');
  return {detections, note:'Real browser detection only; API identity matching above uses synthetic vectors. No cross-image biometric accuracy claim.'};
});
await test('photo delete updates storage without refunding lifetime uploads', async () => {
  if(badPid) good(await call(owner,`/api/photos/${badPid}`,'DELETE'));
  const before=good(await call(owner,'/api/storage'));
  good(await call(owner,`/api/photos/${pid2}`,'DELETE'));
  const after=good(await call(owner,'/api/storage'));
  assert.equal(after.used_bytes,before.used_bytes-full.length-thumb.length);
  assert.equal(after.uploads_used,before.uploads_used); denied(await call(owner,`/api/photos/${pid2}/full`));
});
await test('event team project deletion and cascading storage cleanup', async () => {
  good(await call(owner,`/api/events/${event}`,'DELETE')); good(await call(owner,`/api/crew/${crew}`,'DELETE'));
  good(await call(owner,`/api/weddings/${wid}`,'DELETE')); good(await call(owner,`/api/weddings/${wid2}`,'DELETE'));
  const ov=good(await call(owner,'/api/overview')); assert.equal(ov.weddings.length,0); assert.equal(ov.crew.length,0);
  const s=good(await call(owner,'/api/storage')); assert.equal(s.used_bytes,0); assert.equal(s.weddings.length,0);
  denied(await call(owner,`/api/photos/${pid}/full`));
});
await browser?.close(); await save();
const summary=Object.fromEntries(['pass','fail','blocked'].map(s=>[s,results.filter(x=>x.status===s).length]));
console.log(JSON.stringify({summary,requests:requests.length,output:OUT}));
process.exitCode=summary.fail?1:0;
