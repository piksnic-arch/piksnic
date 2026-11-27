import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
const base=process.env.TEST_BASE||'http://127.0.0.1:5178';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const browser=await chromium.launch();
try{
 const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']});
 const api=async(path,method='GET',data)=>{const r=await context.request.fetch(base+'/api'+path,{method,headers:{Origin:base},...(data===undefined?{}:{data})});assert(r.ok(),`${path}: ${await r.text()}`);return r.json();};
 await api('/signup','POST',{role:'photographer',name:'Gallery QA',studio:'Gallery QA',email:`gallery-${randomUUID()}@example.invalid`,password:randomBytes(24).toString('hex')});
 const w=await api('/weddings','POST',{couple:'Minimal Gallery QA'});
 const first=await api(`/weddings/${w.id}/keys`,'POST',{role:'client'});
 const guest=await api(`/weddings/${w.id}/keys`,'POST',{role:'guest'});
 const before=await api(`/weddings/${w.id}/access`);
 for(let i=0;i<3;i++){assert.equal((await api(`/weddings/${w.id}/keys`,'POST',{role:'client'})).key,first.key);assert.equal((await api(`/weddings/${w.id}/keys`,'POST',{role:'guest'})).key,guest.key);}
 assert.equal((await api(`/weddings/${w.id}/access`)).links.length,before.links.length);
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://accounts.google.com/**',r=>r.abort());
 await page.goto(base+`/studio/weddings/${w.id}/gallery`);
 await page.locator('.gs-section').first().waitFor();
 assert.equal(await page.locator('.gs-section').count(),7);assert.equal(await page.locator('.gs-section[open]').count(),1);
 assert.equal(await page.locator('[data-k=gallery_layout]').first().isVisible(),false);
 await page.locator('summary').filter({hasText:/^Layout$/}).click();await page.locator('[data-k=gallery_layout]').first().waitFor({state:'visible'});assert.equal(await page.locator('.gs-section[open]').count(),1);
 await page.locator('[data-k=gallery_layout][data-v=grid]').click();
 await page.locator('summary').filter({hasText:/^Gallery name$/}).click();await page.locator('[name=gallery_title]').fill('Saved minimal gallery');
 await page.getByText('Access & downloads',{exact:true}).click();await page.locator('[data-ax-share]').first().waitFor();
 assert.equal(await page.locator('[data-ax-new]:visible').count(),0);
 assert.equal(await page.locator('.ax-row:visible').count(),2);assert.equal(await page.locator('[data-ax-new-key]:visible').count(),0);
 await page.locator('[data-ax-share]').first().click();const copied=await page.evaluate(()=>navigator.clipboard.readText());assert(copied.includes('/p/'+first.gallery_token));assert(copied.replace(/-/g,'').includes(first.key));
 assert.equal((await api(`/weddings/${w.id}/keys`,'POST',{role:'client'})).key,first.key);
 await page.getByRole('button',{name:'Save gallery',exact:true}).click();await page.getByText('Gallery saved and shared',{exact:true}).waitFor();
 const saved=(await api(`/weddings/${w.id}`)).wedding;assert.equal(saved.gallery_layout,'grid');assert.equal(saved.gallery_title,'Saved minimal gallery');
 await page.reload();await page.locator('.gs-section').first().waitFor();await page.locator('summary').filter({hasText:/^Layout$/}).click();assert(await page.locator('[data-k=gallery_layout][data-v=grid]').evaluate(b=>b.classList.contains('on')));
 const out=process.env.HOME+'/.cache/e2e/gallery-settings';await mkdir(out,{recursive:true});
 for(const width of [1280,390]){await page.setViewportSize({width,height:900});await page.getByText('Access & downloads',{exact:true}).click();await page.waitForTimeout(280);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+`/${width}.png`,fullPage:true});if(width===1280)await page.getByText('Sharing',{exact:true}).click();}
 await page.emulateMedia({reducedMotion:'reduce'});await page.locator('summary').filter({hasText:/^Layout$/}).focus();await page.keyboard.press('Enter');await page.locator('[data-k=gallery_layout]').first().waitFor({state:'visible'});
 assert.deepEqual(errors,[]);
 console.log('PASS stable host/guest keys, unchanged key count, copy link + key, seven accordion sections, exclusive expansion, persisted layout/title, desktop/phone overflow, keyboard and reduced motion.');
 console.log('Preview project '+w.id);
}finally{await browser.close();}
