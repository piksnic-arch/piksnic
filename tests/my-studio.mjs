import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {quotationDefaults} from '../src/app/quote-controls.js';
const base=process.env.TEST_BASE;assert(base,'Set TEST_BASE to the running draft');
const browser=await chromium.launch();const context=await browser.newContext();const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
const dir=process.env.HOME+'/.cache/e2e/my-studio';await mkdir(dir,{recursive:true});
try{
  const response=await context.request.post(base+'/api/signup',{headers:{Origin:base},data:{role:'photographer',studio:'The Story Studio',name:'Studio test',email:`my-studio-${Date.now()}@test.local`,password:'Local-test-only-42!'}});assert.equal(response.status(),201);
  await page.goto(base+'/studio/my-studio');await page.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  assert.equal(await page.locator('.fr-nav a[data-k="my-studio"]').getAttribute('class'),'on');
  assert.equal(await page.locator('.fr-nav a[data-k="quotations"]').count(),0);
  assert.equal(await page.getByRole('heading',{name:'Recent quotations'}).count(),0);
  const portfolio=page.locator('section').filter({has:page.getByRole('heading',{name:'Portfolio website',exact:true})});
  assert.equal(await portfolio.getByRole('link',{name:'Edit portfolio',exact:true}).getAttribute('href'),'/studio/portfolio');
  await page.getByRole('link',{name:'New quotation',exact:true}).click();await page.locator('[data-setup]').waitFor();
  assert.equal(await page.locator('.fr-nav a[data-k="my-studio"]').getAttribute('class'),'on');
  await page.locator('[data-setup] [name=client]').fill('New client');await page.locator('[data-setup] [name=date]').fill('2027-02-20');await page.locator('[data-setup] [name=amount]').fill('50000');await page.getByRole('button',{name:'Continue to editor'}).click();await page.locator('.quote-builder').waitFor();assert.equal(await page.locator('.q-cover').count(),1);
  const document=quotationDefaults({name:'The Story Studio'});document.client='Ananya & Rohan';document.items[0].rate=50000;document.event='Wedding';document.date='2027-02-20';
  const created=await context.request.post(base+'/api/quotations',{headers:{Origin:base},data:document});assert.equal(created.status(),201);const {id}=await created.json();
  await page.goto(base+'/studio/my-studio');await page.getByRole('heading',{name:'Recent quotations'}).waitFor();
  assert.match(await page.locator('.studio-recent').innerText(),/Ananya & Rohan/);
  await page.getByRole('link',{name:/Ananya & Rohan/}).click();await page.locator('.quote-builder').waitFor();assert.equal(new URL(page.url()).pathname,`/studio/quotations/${id}`);assert.equal(await page.locator('.fr-nav a.on').getAttribute('data-k'),'my-studio');
  await page.goto(base+'/studio/quotations');await page.getByRole('heading',{name:'Quotations',exact:true}).waitFor();
  await page.getByRole('link',{name:'My Studio',exact:true}).last().click();await page.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:900});await page.waitForFunction(()=>!document.querySelector('#view.enter'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert(await page.getByRole('link',{name:'New quotation',exact:true}).isVisible());
    await page.screenshot({path:dir+`/my-studio-${width}.png`,fullPage:true});
  }
  const anon=await browser.newPage();await anon.goto(base+'/studio/my-studio');await anon.waitForURL('**/login?next=*');assert.equal(new URL(anon.url()).pathname,'/login');
  assert.deepEqual(errors,[]);
  const files=['src/app/pages/my-studio.js','src/app/pages/studio.js','src/app/pages/quotations.js','src/app/quote-controls.js','src/app/app.css'];
  const fingerprints=Object.fromEntries(await Promise.all(files.map(async f=>[f,createHash('sha256').update(await readFile(new URL('../'+f,import.meta.url))).digest('hex')])));
  await writeFile(dir+'/result.json',JSON.stringify({passed:true,base,checks:['empty-hub','working-quotation-entry','saved-quotation-access','old-routes','active-menu','portfolio-editor-entry','auth','desktop-mobile'],fingerprints}));
  console.log('PASS My Studio hub, quotation setup and saved routes, active navigation, portfolio editor entry, auth and desktop/phone widths');
}finally{await browser.close();}
