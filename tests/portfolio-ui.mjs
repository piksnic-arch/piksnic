import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.TEST_BASE; assert(base);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); const context = await browser.newContext(); const page = await context.newPage();
try {
  const signup = await context.request.post(base+'/api/signup',{headers:{Origin:base},data:{role:'photographer',studio:'Portfolio test studio',name:'Test owner',email:`portfolio-${Date.now()}@test.local`,password:'Local-test-only-42!'}});
  assert.equal(signup.status(),201,await signup.text());
  await page.goto(base+'/studio/portfolio'); await page.getByRole('heading',{name:'Portfolio editor'}).waitFor({timeout:8000}).catch(async e => { console.error('Page:',page.url(),(await page.locator('body').innerText()).slice(0,1000)); throw e; });
  assert.equal(await page.locator('.portfolio-template-card').count(),10);
  assert.equal(await page.locator('.portfolio-template-card img').count(),60);
  await page.locator('[data-template-preview="masonry"]').click();
  assert(await page.locator('.portfolio-template-dialog').isVisible());
  assert.equal(await page.locator('[data-template-body] img').count(),6);
  await page.locator('[data-template-apply]').click();
  assert.equal(await page.locator('[name=layout]').inputValue(),'masonry');
  await page.locator('[name=title]').fill('My unique studio');
  await page.locator('[name=tagline]').fill('Our unforgettable story');
  await page.locator('[name=about]').fill('Our chosen words');
  await page.locator('[data-template-choose="masonry"]').click();
  assert.equal(await page.locator('[name=title]').inputValue(),'My unique studio');
  await page.locator('[name=gallery_heading]').fill('Favourite moments');
  await page.locator('[name=show_about]').uncheck();
  await page.locator('[name=font]').selectOption('typewriter');
  await page.locator('[name=color]').fill('#112233');
  await page.locator('[name=background]').fill('#eeeeee');
  await page.locator('[data-photos]').setInputFiles('public/demo/wedding-joke.jpg');
  await page.locator('.portfolio-preview .portfolio-images img').waitFor();
  await page.locator('.portfolio-photo-control summary').click();
  await page.locator('[data-photo-index="0"][data-photo-field="x"]').fill('70');
  await page.locator('[data-photo-index="0"][data-photo-field="y"]').fill('30');
  await page.locator('[data-photo-index="0"][data-photo-field="zoom"]').fill('150');
  assert.match(await page.locator('.portfolio-preview .portfolio-images img').getAttribute('style'), /clip-path: inset\(16\.6/);
  await page.locator('[name=section_order]').selectOption('about,gallery');
  await page.getByRole('button',{name:'Refresh preview'}).click();
  assert.equal(await page.locator('.portfolio-preview .portfolio-hero h2').textContent(),'Our unforgettable story');
  await page.getByRole('button',{name:'Save changes'}).click(); await page.getByText('Saved',{exact:true}).waitFor({timeout:8000}).catch(async e => { console.error('Save status:',await page.locator('[data-state]').innerText(),'Error:',await page.locator('[data-error]').innerText()); throw e; });
  await page.reload(); await page.getByRole('heading',{name:'Portfolio editor'}).waitFor();
  assert.equal(await page.locator('[name=title]').inputValue(),'My unique studio');
  assert.equal(await page.locator('[name=layout]').inputValue(),'masonry'); assert.equal(await page.locator('[name=gallery_heading]').inputValue(),'Favourite moments'); assert.equal(await page.locator('[name=show_about]').isChecked(),false); assert.equal(await page.locator('[name=font]').inputValue(),'typewriter');
  assert.equal(await page.locator('[name=color]').inputValue(),'#112233'); assert.equal(await page.locator('[name=background]').inputValue(),'#eeeeee');
  assert.equal(await page.locator('.portfolio-preview .portfolio-images img').count(),1);
  assert.equal(await page.locator('[data-photo-index="0"][data-photo-field="x"]').inputValue(),'70');
  assert.equal(await page.locator('[data-photo-index="0"][data-photo-field="y"]').inputValue(),'30');
  assert.equal(await page.locator('[data-photo-index="0"][data-photo-field="zoom"]').inputValue(),'150');
  assert.equal(await page.locator('[name=section_order]').inputValue(),'about,gallery');
  for (const width of [390,1280]) { await page.setViewportSize({width,height:900}); assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`overflow at ${width}`); }
  if (process.env.PORTFOLIO_SCREENSHOT) { await page.setViewportSize({width:1280,height:900}); await page.screenshot({path:process.env.PORTFOLIO_SCREENSHOT,fullPage:true}); }
  console.log('PASS portfolio content, design, photo, preview refresh, save/reload, phone and desktop widths');
} finally { await browser.close(); }
