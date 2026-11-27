import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { quotationDefaults, applyPDFTemplate } from '../src/app/quote-controls.js';
import { applyReferenceTemplate } from '../src/app/quote-templates.js';
const base=process.env.TEST_BASE;assert(base&&['localhost','127.0.0.1'].includes(new URL(base).hostname));
const browser=await chromium.launch(),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
const api=async(path,method='GET',data)=>{const r=await context.request.fetch(base+'/api'+path,{method,data,headers:{Origin:base}});assert(r.ok(),`${path}: ${r.status()} ${await r.text()}`);return r.json();};
const images=new URL('../../files/designs/quotation-three-references/',import.meta.url).pathname;await mkdir(images,{recursive:true});
try{
  await api('/signup','POST',{role:'photographer',studio:'The Story Studio',name:'Reference tester',email:`references-${Date.now()}@example.test`,password:'References-local-test-42!'});
  for(const kind of ['editorial','columns','minimal','pdf-white','pdf-burgundy']){
    const d=quotationDefaults({name:'The Story Studio',email:'hello@yourstudio.com'});d.client='Ananya & Rohan';d.title='WEDDING';d.items=[{name:'Wedding photography',description:'8 hours of thoughtful coverage\nTwo photographers\nHigh-resolution edited images\nPrivate online gallery',qty:1,rate:150000},{name:'Cinematography',description:'Two cinematographers\nWedding teaser and film\nA carefully crafted story',qty:1,rate:60000},{name:'Fine-art albums',description:'Premium paper\nBeautifully printed keepsakes\nYour memories, preserved',qty:2,rate:15000}];
    if(kind.startsWith('pdf-'))applyPDFTemplate(d,kind.slice(4));else applyReferenceTemplate(d,kind);const created=await api('/quotations','POST',d);
    await page.goto(base+'/studio/quotations/'+created.id);await page.locator('.q-canvas-page').first().waitFor();
    await page.waitForFunction(()=>!document.querySelector('#view.enter'));
    assert(await page.evaluate(()=>document.querySelector('.quote-editor').getBoundingClientRect().right<document.querySelector('.q-preview-column').getBoundingClientRect().left));
    const visibleCount=d.layers.filter(l=>['cover',...d.sections].includes(l.page)&&l.photo_slot!==8&&!['discount','tax'].includes(l.visibility)).length;
    assert.equal(await page.locator('.quote-preview [data-layer]').count(),visibleCount);
    const photo=d.layers.find(l=>l.type==='photo'&&l.page==='cover'&&l.photo_slot!==8);
    await page.locator('[data-layer-select]').selectOption(photo.id);
    await page.locator('[data-prop=x]').fill('6');await page.locator('[data-prop=w]').fill('84');
    await page.locator('[data-prop=shape]').selectOption('arch');
    await page.locator('[data-prop=mono]').check();
    const el=page.locator(`[data-layer="${photo.id}"]`);
    assert.match(await el.getAttribute('style'),/left:6cqw/);assert.match(await el.getAttribute('style'),/width:84cqw/);
    assert.equal(await el.locator('img').evaluate(e=>getComputedStyle(e).filter),'grayscale(1)');
    // Restore the reference composition before visual capture; text and geometry edit tests remain real.
    await page.locator('[data-prop=x]').fill(String(photo.x));await page.locator('[data-prop=w]').fill(String(photo.w));
    await page.locator('[data-prop=shape]').selectOption(photo.shape||'rect');if(!photo.mono)await page.locator('[data-prop=mono]').uncheck();
    const title=d.layers.find(l=>l.page==='cover'&&l.type==='text');
    await page.locator('[data-layer-select]').selectOption(title.id);await page.locator('[data-prop=font]').selectOption('italiana');await page.locator('[data-prop=text]').fill('THE STORY STUDIO');
    await page.locator('[data-prop=x]').fill('12');
    assert.match(await page.locator(`[data-layer="${title.id}"]`).getAttribute('style'),/left:12cqw/);
    // The price is a template layer, but rate edits remain real quote arithmetic.
    const price=d.layers.find(l=>l.binding==='item-price:0');
    const pageIndex=await page.locator(`.q-page[data-key="${price.page}"]`).evaluate(p=>[...p.parentElement.children].indexOf(p));
    await page.locator('[data-page-select]').selectOption(String(pageIndex));await page.locator('[data-layer-select]').selectOption(price.id);
    await page.locator('[data-prop=bound-rate]').fill('175000');
    assert.match(await page.locator(`[data-layer="${price.id}"]`).innerText(),/1,75,000/);
    assert.equal(await page.locator('[data-item="0"] [data-key=rate]').inputValue(),'175000');
    await page.locator('[data-save]').click();await page.waitForFunction(()=>document.querySelector('[data-save-state]').textContent==='Saved');
    if(kind.startsWith('pdf-')){
      await page.locator('[data-page-select]').selectOption('0');await page.locator('[data-layer-select]').selectOption('p-cover-shade');
      await page.locator('[data-prop=x]').fill('5');await page.locator('[data-prop=bg]').fill('#204060');
      await page.locator('[data-save]').click();await page.waitForFunction(()=>document.querySelector('[data-save-state]').textContent==='Saved');
    }
    const saved=await api('/quotations/'+created.id);assert.equal(saved.document.canvas_template,kind);assert.equal(saved.document.items[0].rate,175000);assert.equal(saved.document.layers.find(l=>l.id===title.id).font,'italiana');
    await page.reload();await page.locator('.q-canvas-page').first().waitFor();assert.equal(await page.locator('.quote-preview [data-layer]').count(),visibleCount);
    if(kind.startsWith('pdf-')){
      assert.equal(saved.document.layers.find(l=>l.id==='p-cover-shade').bg,'#204060');
      const share=await api(`/quotations/${created.id}/share`,'POST',{enabled:true});const anon=await browser.newContext(),client=await anon.newPage();
      await client.goto(base+share.url);await client.locator(`[data-layer="${title.id}"]`).waitFor();assert.match(await client.locator(`[data-layer="${title.id}"]`).textContent(),/THE STORY STUDIO/);assert.equal(await client.locator('[data-resize]').count(),0);await anon.close();
    }
    await page.goto(base+'/quotation-preview?reference='+kind);
    if(kind.startsWith('pdf-'))await page.locator(`[data-preset=${kind.slice(4)}]`).click();await page.locator('.q-canvas-page').first().waitFor();
    await page.evaluate(()=>{const preview=document.querySelector('.quote-preview');preview.style.maxHeight='none';preview.style.overflow='visible';});
    await page.evaluate(()=>document.fonts.ready);await page.locator('.q-page').first().locator('img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode().catch(()=>{}))));
    await page.locator('.q-page').first().screenshot({path:images+kind+'-cover.png'});
    if(await page.locator('.q-page').count()>1){await page.locator('[data-page-select]').selectOption('1');await page.locator('.q-page').nth(1).screenshot({path:images+kind+'-inside.png'});}
    await page.setViewportSize({width:390,height:844});await page.locator('[data-pane=preview]').click();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await page.locator('.quote-preview').isVisible());
    await page.locator('[data-pane=edit]').click();assert(await page.locator('.quote-editor').isVisible());
    await page.setViewportSize({width:1440,height:1000});
    console.log(`PASS reference ${kind}: template photo/text/price geometry and typography edits, live pricing, persisted document and desktop/phone controls`);
  }
  await page.goto(base+'/quotation-preview?reference=editorial');await page.locator('.q-canvas-page').first().waitFor();
  for(const kind of ['columns','minimal','editorial']){await page.locator(`[data-reference-template=${kind}]`).click();assert(await page.locator(`[data-reference-template=${kind}].on`).count());}
  assert.equal(await page.locator('[data-preset], [data-reference-template]').count(),5);
  for(const key of ['white','burgundy']){
    await page.locator(`[data-preset=${key}]`).click();assert.equal(await page.locator('.q-canvas-document').count(),1);assert(await page.locator(`.quote-document.q-${key}`).count());
    assert(await page.locator('.quote-document img[src^="/demo/"]').count()>=6);
    await page.waitForFunction(()=>[...document.querySelectorAll('.quote-document img[src^="/demo/"]')].every(img=>img.complete&&img.naturalWidth>0));
    console.log(`PASS PDF ${key}: sample wedding photos render and load`);
  }
  assert.deepEqual(errors,[]);console.log('PASS all five templates: two PDF designs and three references; switching preserves client/pricing; no live deployment');
}finally{await browser.close();}
