import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
const base=process.env.TEST_BASE||'http://127.0.0.1:5178';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname),'Local testing only');
const browser=await chromium.launch();
try{
const context=await browser.newContext();const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('https://accounts.google.com/**',r=>r.abort());
const scripts=[];page.on('response',r=>{if(r.request().resourceType()==='script')scripts.push(r.url());});
await page.goto(base+'/');await page.getByRole('heading',{name:/Store, share and deliver/}).waitFor();
assert(!scripts.some(u=>/\/(studio|quote-canvas|portfolio|face-api)[-.]/.test(u)),'Landing fetched private editor code');
console.log('PASS public landing does not fetch studio, portfolio, quotation canvas or face recognition scripts');
const r=await context.request.post(base+'/api/signup',{headers:{Origin:base},data:{role:'photographer',name:'Performance Test',studio:'Performance Studio',email:`performance-${randomUUID()}@example.invalid`,password:randomBytes(24).toString('base64url')}});assert.equal(r.status(),201,await r.text());
await page.goto(base+'/studio');await page.locator('[data-upload]').waitFor();
const times=[];
for(const width of [1280,390]){
 await page.setViewportSize({width,height:900});
 for(const section of ['calendar','weddings','storage','team','settings','my-studio','imports','']){
 const start=Date.now();await page.locator(`.fr-nav a[data-k="${section}"]`).click();await page.waitForFunction(()=>{const v=document.querySelector('#view');return v&&v.getAttribute('aria-busy')!=='true'&&v.textContent.trim().length>0;});
 assert.equal(await page.getByText('Could not load this page',{exact:true}).count(),0,section);
 assert(!/Loading…/.test(await page.locator('#view').innerText()),section+' stuck loading');
 times.push({section:section||'dashboard',width,ms:Date.now()-start});
 }
}
await page.route('**/api/overview',async route=>{await new Promise(r=>setTimeout(r,500));await route.continue();});
await page.locator('.fr-nav a[data-k="calendar"]').click();await page.getByRole('status').filter({hasText:'Loading…'}).waitFor();await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor();
await page.locator('.fr-nav a[data-k=""]').click();await page.locator('.fr-nav a[data-k="settings"]').click();await page.getByRole('heading',{name:'Settings',exact:true}).waitFor();await page.waitForTimeout(700);assert(await page.getByRole('heading',{name:'Settings',exact:true}).isVisible(),'Late response overwrote navigation');
assert.deepEqual(errors,[]);console.log('PASS slow requests show progress and late responses cannot overwrite the current route');console.log(JSON.stringify({routes:times,errors}));
}finally{await browser.close();}
