import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base=process.env.TEST_BASE;
assert(base,'Set TEST_BASE to the draft');
const browser=await chromium.launch({headless:true, ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {})});
const owner=await browser.newContext(), host=await browser.newContext();
const page=await owner.newPage(), hp=await host.newPage();
const errors=[]; page.on('pageerror',e=>errors.push(e.message)); hp.on('pageerror',e=>errors.push(e.message));
const api=async(ctx,path,method='GET',data)=>{
 const r=await ctx.request.fetch(base+'/api'+path,{method,data,headers:{Origin:base}});
 assert(r.ok(),`${path}: ${r.status()} ${await r.text()}`); return r.json();
};
try {
 const stamp=Date.now();
 await api(owner,'/signup','POST',{role:'photographer',name:'Package Test',studio:'Package Studio',email:`package-${stamp}@test.local`,password:'Local-test-only-42!'});
 const w=await api(owner,'/weddings','POST',{couple:'One-time package test'});
 await api(owner,`/weddings/${w.id}`,'PATCH',{gallery_on:true});
 await page.goto(base+`/studio/weddings/${w.id}/overview`);
 await page.locator('[data-package]').waitFor();
 await page.locator('[name=name]').fill('10,000 photos / 3 months');
 await page.locator('[name=amount]').fill('5000');
 await page.getByRole('button',{name:'Offer package',exact:true}).click();
 await page.getByText('Awaiting first payment',{exact:true}).waitFor();
 const detail=await api(owner,`/weddings/${w.id}`);
 await api(host,'/signup','POST',{role:'client',gallery:true,name:'Package Host',email:`host-${stamp}@test.local`,password:'Local-test-only-42!'});
 await api(host,'/enter','POST',{role:'client',key:detail.wedding.client_key});
 await hp.goto(base+'/p/'+detail.wedding.gallery_token);
 await hp.locator('[data-report]').waitFor();
 await hp.locator('[name=reference]').fill('UPI-test-123');
 await hp.locator('[data-report] button').click();
 await hp.getByText(/Payment reported. Waiting/).waitFor();
 await page.reload();
 await page.getByRole('button',{name:'Confirm payment received',exact:true}).click();
 await page.getByRole('button',{name:'Confirm received',exact:true}).click();
 await page.getByText(/Active until/).waitFor();
 await hp.reload();
 await hp.getByText(/Active until/).waitFor();
 for(const width of [390,1280]) {
  await hp.setViewportSize({width,height:850});
  assert(await hp.locator('[data-host-package]').isVisible());
  assert(await hp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Host horizontal overflow');
  await page.setViewportSize({width,height:850});
  assert(await page.locator('[data-event-package]').isVisible());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Owner horizontal overflow');
 }
 assert.equal((await api(owner,`/weddings/${w.id}/package`)).active,true);
 assert.deepEqual(errors,[]);
 console.log('PASS real browser: create offer, host reports payment, photographer confirms, host access activates, phone/desktop layouts');
} finally { await browser.close(); }
