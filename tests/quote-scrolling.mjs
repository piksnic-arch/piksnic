import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { quotationDefaults } from '../src/app/quote-controls.js';
const base=process.env.TEST_BASE;assert(base&&['localhost','127.0.0.1'].includes(new URL(base).hostname));
const browser=await chromium.launch(),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
  const r=await context.request.post(base+'/api/signup',{headers:{Origin:base},data:{role:'photographer',name:'Scroll test',studio:'Scroll Studio',email:`scroll-${Date.now()}@example.test`,password:'Scroll-test-only-42!'}});assert(r.ok());
  const d=quotationDefaults({name:'Scroll Studio'});d.client='Scroll client';d.items[0].rate=100000;
  const q=await context.request.post(base+'/api/quotations',{headers:{Origin:base},data:d});assert(q.ok());const {id}=await q.json();
  for(const route of ['/quotation-preview','/quotation-preview?reference=editorial','/studio/quotations/'+id]){
    await page.goto(base+route);await page.locator('.quote-document').waitFor();await page.waitForFunction(()=>!document.querySelector('#view.enter'));
    assert(await page.evaluate(()=>document.querySelector('.quote-editor').getBoundingClientRect().right<document.querySelector('.q-preview-column').getBoundingClientRect().left));
    const styles=await page.evaluate(()=>{
      const w=getComputedStyle(document.querySelector('.q-reference-workspace'));
      const columns=['.quote-editor','.quote-preview'].map(s=>{const el=document.querySelector(s),c=getComputedStyle(el);return {overflow:c.overflowY,max:c.maxHeight,top:el.scrollTop};});
      return {border:w.borderTopWidth,radius:w.borderTopLeftRadius,background:w.backgroundImage,columns};
    });
    assert.equal(styles.border,'0px');assert.equal(styles.radius,'0px');assert.equal(styles.background,'none');
    for(const c of styles.columns){assert.equal(c.overflow,'visible');assert.equal(c.max,'none');assert.equal(c.top,0);}
    for(const selector of ['.quote-editor','.quote-preview']){
      await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
      const b=await page.locator(selector).boundingBox();assert(b);
      await page.mouse.move(b.x+Math.min(b.width/2,180),Math.min(b.y+180,800));await page.mouse.wheel(0,550);
      await page.waitForFunction(()=>window.scrollY>100);
      assert.equal(await page.locator(selector).evaluate(el=>el.scrollTop),0,'Wheel scrolls document, not '+selector);
    }
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    const picker=page.locator('[data-page-select]'),count=await picker.locator('option').count();
    await picker.selectOption(String(count-1));
    await page.waitForFunction(()=>{const last=[...document.querySelectorAll('.quote-preview .q-page')].at(-1);return Math.abs(last.getBoundingClientRect().top-70)<25;},{},{timeout:10000});
    assert.equal(await page.locator('.quote-preview').evaluate(el=>el.scrollTop),0);
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    const before=await page.locator('[name=client]').inputValue();await page.locator('[name=client]').fill(before+' updated');
    assert.match(await page.locator('.quote-document').textContent(),/updated/);
    console.log('PASS full-page scrolling: '+route+'; no glass frame or nested scrollbars; wheel over both columns and page selector move document');
  }
  await page.setViewportSize({width:390,height:844});await page.goto(base+'/quotation-preview?reference=minimal');
  await page.locator('[data-pane=preview]').click();assert(await page.locator('.quote-preview').isVisible());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.mouse.move(190,450);await page.mouse.wheel(0,500);await page.waitForFunction(()=>window.scrollY>100);
  await page.locator('[data-pane=edit]').click();assert(await page.locator('.quote-editor').isVisible());
  assert.deepEqual(errors,[]);console.log('PASS full-page quotation scrolling on desktop and phone; live editing and mobile tabs preserved; no deployment');
}finally{await browser.close();}
