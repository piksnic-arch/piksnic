import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
const base=process.env.BASE || 'http://127.0.0.1:5179';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext();
const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try {
  const signup=await context.request.post(base+'/api/signup',{headers:{Origin:base},data:{role:'photographer',name:'Preview test',studio:'The Story Studio',email:`quote-preview-${Date.now()}@example.test`,password:'Local-preview-test-42!'}});
  assert(signup.ok(),await signup.text());
  await mkdir('/tmp/quote-card-check',{recursive:true});
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:1000});
    await page.goto(base+'/studio/quotations/new');
    await page.locator('.q-template-preview').first().waitFor();
    assert.equal(await page.locator('.q-template-preview').count(),5);
    assert(await page.locator('.q-template-sheet .q-page').count()>15);
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.querySelectorAll('.q-template-preview img')].map(img=>img.decode()));});
    const sizes=await page.locator('.q-template-card').evaluateAll(els=>els.map(el=>({height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width,halves:[...el.querySelector('.q-template-mini').children].map(c=>c.getBoundingClientRect().width)})));
    sizes.forEach(size=>{assert(size.height>(width===390?158:202),'Cards are taller');assert(Math.abs(size.halves[0]-size.halves[1])<1);});
    const selected=await page.locator('input[name="template"]:checked').inputValue();
    for(const card of await page.locator('.q-template-card').all()){
      const pages=card.locator('[data-template-page]'),total=await pages.count();
      const counter=card.locator('[data-template-counter]');
      for(let i=1;i<total;i++){
        await card.locator('[data-template-step="1"]').click();
        assert.equal(await counter.textContent(),`${i+1}/${total}`);
        assert(await pages.nth(i).isVisible());
        assert(await pages.nth(i).evaluate(el=>{
          const page=el.getBoundingClientRect(),frame=el.parentElement.getBoundingClientRect();
          return ['top','bottom','left','right'].every(edge=>Math.abs(page[edge]-frame[edge])<1)&&Math.abs(page.height-page.width*1.414)<1;
        }),'Each full page fits without cropping');
        assert.equal(await page.locator('input[name="template"]:checked').inputValue(),selected);
      }
      await card.locator('[data-template-step="1"]').click();
      assert.equal(await counter.textContent(),`1/${total}`);
      await card.locator('[data-template-step="-1"]').focus();
      await page.keyboard.press('Enter');
      assert.equal(await counter.textContent(),`${total}/${total}`);
      await page.keyboard.press('Space');
      assert.equal(await counter.textContent(),`${total-1}/${total}`);
      assert.equal(await page.locator('.q-template-card [data-template-page]:visible').count(),5);
      await page.locator('[data-setup]').waitFor();
    }
    for(const card of await page.locator('.q-template-card').all()){
      const fill=await card.evaluate(el=>{
        const frame=el.querySelector('.q-template-preview').getBoundingClientRect();
        const sheet=el.querySelector('[data-template-page]:not([hidden])').getBoundingClientRect();
        const panel=el.querySelector('.q-template-browser').getBoundingClientRect();
        const arrows=[...el.querySelectorAll('.q-template-nav button')].map(b=>b.getBoundingClientRect());
        return {frame,sheet,panel,arrows,card:el.getBoundingClientRect()};
      });
      assert(Math.abs(fill.frame.width-fill.panel.width)<2,'Preview fills panel width');
      assert(Math.abs(fill.sheet.width-fill.frame.width)<1,'Actual page fills preview width');
      assert(Math.abs(fill.sheet.top-fill.card.top)<=1.1&&Math.abs(fill.sheet.bottom-fill.card.bottom)<=1.1,'Only the card border separates the page from its top and bottom edges');
      assert(Math.abs(fill.sheet.left-(fill.card.left+fill.card.width/2))<1&&Math.abs(fill.sheet.right-fill.card.right)<=1.1,'Full page occupies exactly the right half');
      for(const arrow of fill.arrows){
        assert(arrow.top>=fill.sheet.top&&arrow.bottom<=fill.sheet.bottom+1&&fill.sheet.bottom-arrow.bottom<8,'Arrow sits at the bottom of the page');
        assert(arrow.left>=fill.sheet.left&&arrow.right<=fill.sheet.right,'Arrow stays within preview width');
      }
      assert(Math.abs(fill.frame.height-fill.panel.height)<1,'No separate navigation section');
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow');
    for(const value of ['ref-editorial','ref-columns','ref-minimal','white','burgundy']){
      await page.locator(`input[value="${value}"]`).check();
      assert.equal(await page.locator('input[name="template"]:checked').inputValue(),value);
    }
    // Return every card to the cover before the visual review.
    for(const card of await page.locator('.q-template-card').all()){
      await card.locator('[data-template-step="1"]').click();
      await card.locator('[data-template-step="1"]').click();
    }
    await page.locator('.q-template-picker').screenshot({path:`/tmp/quote-card-check/${width}.png`});
    await page.locator('[name="client"]').fill('Ananya & Rohan');
    await page.locator('[name="date"]').fill('2027-01-10');
    await page.locator('[name="amount"]').fill('250000');
    await page.locator('[data-setup] button[type="submit"]').click();
    if(width===390)await page.locator('[data-pane="preview"]').click();
    await page.locator('.quote-preview .quote-document').waitFor();
    assert(await page.locator('.quote-preview .q-page').count()>1);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: all template pages browsed on all five cards, forward/back wrapping, keyboard arrows, independent counters, unchanged selection, taller cards with equal halves, full uncropped pages and glass arrows directly over each preview without a separate navigation section, all images loaded, setup to editor on desktop and phone without overflow or JS errors. Screenshots: /tmp/quote-card-check');
} finally {await browser.close();}
