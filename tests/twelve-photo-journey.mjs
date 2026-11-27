import { chromium } from '/opt/mind-playwright/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import { randomUUID, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const base='http://localhost:5178';
const browser=await chromium.launch({headless:true});
const results=[]; const contexts=[];
async function account(role,name){const c=await browser.newContext();contexts.push(c);const email=`piksnic-test-${randomUUID()}@gmail.com`;const r=await c.request.post(base+'/api/signup',{headers:{Origin:base},data:{role,gallery:role!=='photographer',event_name:'12 Photo Test Event',name,studio:'12 Photo Journey Studio',email,password:randomBytes(24).toString('base64url')+'!9aA'}});assert.equal(r.status(),201,await r.text());return c;}
async function api(c,path,method='GET',data){const r=await c.request.fetch(base+'/api'+path,{method,headers:{Origin:base},...(data===undefined?{}:{data})});return r;}
async function good(c,path,method='GET',data){const r=await api(c,path,method,data);assert(r.ok(),`${method} ${path}: ${r.status()} ${await r.text()}`);return r.json();}
async function check(name,fn){try{await fn();results.push({name,pass:true});console.log('PASS '+name);}catch(e){results.push({name,pass:false,error:e.message});console.error('FAIL '+name+': '+e.message);}}
let owner,w,photos,hk,gk;
try{
owner=await account('photographer','12 Photo Test Photographer');
w=await good(owner,'/weddings','POST',{couple:'12 Uploaded Photos — Complete Journey',kind:'wedding',start_date:'2026-12-12',end_date:'2026-12-12'});
const event=await good(owner,`/weddings/${w.id}/events`,'POST',{name:'Wedding Day / Sample Photos',date:'2026-12-12'});
const page=await owner.newPage();await page.goto(base+`/studio/weddings/${w.id}/photos`);await page.locator('.upl').waitFor({state:'attached'});
const folder=fileURLToPath(new URL('../../files/sample photos/',import.meta.url));
const names=(await readdir(folder)).filter(n=>/\.jpe?g$/i.test(n));assert.equal(names.length,12);
console.log('Uploading all 12 supplied camera photos through the real UI');
await page.locator('.upl').setInputFiles(names.map(n=>folder+n));
for(let attempt=0;attempt<180;attempt++){const d=await good(owner,`/weddings/${w.id}`);if(d.photos.length===12)break;if(attempt%10===0)console.log(`Upload progress: ${d.photos.length}/12; ${await page.locator('.progress').innerText().catch(()=> 'progress unavailable')}`);await new Promise(r=>setTimeout(r,2000));}
assert.equal((await good(owner,`/weddings/${w.id}`)).photos.length,12,'Upload did not complete within six minutes');
photos=(await good(owner,`/weddings/${w.id}`)).photos;
await check('All 12 actual filenames stored',async()=>{assert.equal(photos.length,12);assert.deepEqual(photos.map(p=>p.filename).sort(),names.sort());});
await good(owner,`/weddings/${w.id}`,'PATCH',{gallery_on:1,gallery_download:1});
hk=await good(owner,`/weddings/${w.id}/keys`,'POST',{role:'client'});gk=await good(owner,`/weddings/${w.id}/keys`,'POST',{role:'guest'});
const detail=await good(owner,`/weddings/${w.id}`);const token=detail.wedding.gallery_token;
console.log('Gallery: '+base+'/p/'+token+'; host and guest keys generated (not logged).');
const anonymous=await browser.newContext();contexts.push(anonymous);
await check('Anonymous gallery and direct photo bytes are blocked',async()=>{for(const p of ['/gallery/'+token,`/photos/${photos[0].id}/full`])assert(!(await api(anonymous,p)).ok());});
for(const label of ['host','client','guest']){
 const role=label==='guest'?'guest':'client',c=await account(role,'Test '+label);
 await check(label+' cannot enter using the wrong role key',async()=>{assert(!(await api(c,'/enter','POST',{role,key:role==='guest'?hk.key:gk.key})).ok());});
 await good(c,'/enter','POST',{role,key:role==='guest'?gk.key:hk.key});
 await check(label+' sees exactly the 12 uploaded photos',async()=>{const g=await good(c,'/gallery/'+token);assert.equal(g.photos.length,12);});
 await check(label+' can download real image bytes',async()=>{const r=await api(c,`/photos/${photos[0].id}/full?download=1`);assert(r.ok());assert((await r.body()).length>1000);assert.match(r.headers()['content-type'],/image/);});
 if(label==='client'){
 await check('Submitted host selections lock subsequent client submission',async()=>{const r=await api(c,'/gallery/'+token+'/picks','POST',{ids:[photos[1].id]});assert.equal(r.status(),409,await r.text());});
 await good(owner,`/weddings/${w.id}/reopen-picks`,'POST',{});
 }
 await check(label+' selections respect permissions',async()=>{const r=await api(c,'/gallery/'+token+'/picks','POST',{ids:[photos[0].id]});assert.equal(r.ok(),role==='client',await r.text());});
 await check(label+' cannot modify photographer project',async()=>{assert(!(await api(c,`/weddings/${w.id}`,'PATCH',{couple:'Unauthorized'})).ok());});
 const p=await c.newPage();await p.goto(base+'/p/'+token);await p.getByRole('heading',{name:'12 Uploaded Photos — Complete Journey',exact:true}).waitFor();await p.screenshot({path:process.env.HOME+'/.cache/e2e/twelve-'+label+'.png',fullPage:true});
 if(label==='host'){
 await check('Host downloads one ZIP containing all twelve photos',async()=>{await p.locator('[data-act=download]').click();const downloading=p.waitForEvent('download');await p.getByText('All photos (12)',{exact:true}).click();const download=await downloading;assert.match(download.suggestedFilename(),/\.zip$/);const stream=await download.createReadStream();const chunks=[];for await(const chunk of stream)chunks.push(chunk);const bytes=Buffer.concat(chunks);const end=bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));assert(end>=0,'ZIP central directory missing');assert.equal(bytes.readUInt16LE(end+10),12);});
 await check('Gallery sharing offers Copy link without sending externally',async()=>{await p.locator('[data-act=share]').click();assert(await p.getByText('Copy link',{exact:true}).isVisible());await p.keyboard.press('Escape');});
 await check('Gallery renders at phone and desktop widths',async()=>{for(const width of [390,1280]){await p.setViewportSize({width,height:900});assert(await p.getByRole('heading',{name:'12 Uploaded Photos — Complete Journey',exact:true}).isVisible());assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}});
 }
}
const access=await good(owner,`/weddings/${w.id}/access`);console.log('Access response shape: '+Object.keys(access).join(','));
await check('Owner project still has correct name and twelve photos',async()=>{const d=await good(owner,`/weddings/${w.id}`);assert.equal(d.photos.length,12);assert.equal(d.wedding.couple,'12 Uploaded Photos — Complete Journey');});
await check('All twelve uploaded photos belong to the newly created event section',async()=>{assert(photos.every(p=>p.event_id===event.id),JSON.stringify(photos.map(p=>p.event_id)));});
const guestContext=contexts[contexts.length-1];
const guestLink=access.links.find(l=>l.role==='guest');assert(guestLink);
await good(owner,`/access-links/${guestLink.id}`,'PATCH',{can_download:0,can_select:0});
await check('Removing guest download permission blocks original downloads immediately',async()=>{assert(!(await api(guestContext,`/photos/${photos[0].id}/full?download=1`)).ok());assert.equal((await good(guestContext,'/gallery/'+token)).photos.length,12);});
await good(owner,`/access-links/${guestLink.id}`,'PATCH',{event_ids:[event.id+100000]});
await check('Section restrictions hide photos and block direct bytes',async()=>{assert.equal((await good(guestContext,'/gallery/'+token)).photos.length,0);assert(!(await api(guestContext,`/photos/${photos[0].id}/thumb`)).ok());});
await good(owner,`/access-links/${guestLink.id}`,'PATCH',{event_ids:[],can_download:1});
await check('Restoring permissions restores all twelve photos and downloads',async()=>{assert.equal((await good(guestContext,'/gallery/'+token)).photos.length,12);assert((await api(guestContext,`/photos/${photos[0].id}/full?download=1`)).ok());});
await good(owner,`/access-links/${guestLink.id}`,'PATCH',{regenerate:true});
await check('Regeneration ends existing guest access and rejects the old key',async()=>{assert(!(await api(guestContext,'/gallery/'+token)).ok());assert(!(await api(guestContext,'/enter','POST',{role:'guest',key:gk.key})).ok());});
console.log('Created event section '+event.id+'; separate nested-folder import is not covered by this UI upload.');
}catch(e){results.push({name:'Journey execution',pass:false,error:e.stack});console.error(e.stack);}finally{await writeFile(process.env.HOME+'/.cache/e2e/twelve-photo-results.json',JSON.stringify({results,weddingId:w?.id,photos:photos?.length},null,2));await browser.close();}
assert(results.length>0);assert.equal(results.filter(r=>!r.pass).length,0,'Journey failures: inspect results');
