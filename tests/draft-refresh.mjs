import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {chromium} from 'playwright';
const base=process.env.TEST_BASE;assert(base,'Set TEST_BASE to the running isolated draft');
const draftOutput=process.env.DRAFT_OUTPUT || '.draft-dist';
const hash=data=>createHash('sha256').update(data).digest('hex');
const dir=process.env.HOME+'/.cache/e2e/draft-refresh';await mkdir(dir,{recursive:true});
const browser=await chromium.launch();const context=await browser.newContext();const page=await context.newPage();
const email=`refresh-${Date.now()}@test.local`,password='Local-refresh-test-only-42!';
try{
  let r=await context.request.post(base+'/api/signup',{headers:{Origin:base},data:{role:'photographer',studio:'Refresh Test Studio',name:'Refresh test',email,password}});assert.equal(r.status(),201);
  r=await context.request.post(base+'/api/logout',{headers:{Origin:base},data:{}});assert.equal(r.status(),200);
  await page.goto(base+'/studio/my-studio');await page.waitForURL('**/login?next=*');
  await page.locator('[name=email]').fill(email);await page.locator('[name=password]').fill(password);await page.locator('form button[type=submit]').click();
  await page.waitForURL('**/studio/my-studio');await page.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  await page.reload();await page.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  const tab=await context.newPage();await tab.goto(base+'/studio/my-studio');await tab.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  const before=await readFile(`${draftOutput}/index.html`),beforeHash=hash(before);
  const scripts=[...before.toString().matchAll(/(?:src|href)="(\/assets\/[^" ]+\.(?:js|css))"/g)].map(x=>x[1]);assert(scripts.length>=2);
  console.log('PASS password login returns to My Studio; refresh and new tab retain account');
  const build=await promisify(execFile)('npm',['run','build'],{cwd:process.cwd(),timeout:60000});assert.match(build.stdout,/built in/);
  assert.equal(hash(await readFile(`${draftOutput}/index.html`)),beforeHash,'Production build changed draft HTML');
  for(const path of ['/','/studio/my-studio','/studio/quotations/new',...scripts]){const response=await context.request.get(base+path);assert.equal(response.status(),200,`After publish build: ${path}`);}
  await page.reload();await page.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  await tab.reload();await tab.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  const reopened=await browser.newContext({storageState:await context.storageState()});const reopenedPage=await reopened.newPage();await reopenedPage.goto(base+'/studio/my-studio');await reopenedPage.getByRole('heading',{name:'My Studio',exact:true}).waitFor();
  await page.getByRole('link',{name:'New quotation',exact:true}).click();await page.locator('[data-setup]').waitFor();await page.reload();await page.locator('[data-setup]').waitFor();assert.equal(new URL(page.url()).pathname,'/studio/quotations/new');
  for(const width of [1280,390]){await page.setViewportSize({width,height:900});await page.goto(base+'/studio/my-studio');await page.getByRole('heading',{name:'My Studio',exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('#view.enter'));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:dir+`/refresh-${width}.png`,fullPage:true});}
  const code=await readFile('dist/_worker.js','utf8');assert(!code.includes('studio-tools.js'));
  assert.equal(hash(await readFile(`${draftOutput}/index.html`)),beforeHash);
  const files=['vite.config.js','package.json','wrangler.jsonc','.gitignore','tests/draft-refresh.mjs'];const fingerprints=Object.fromEntries(await Promise.all(files.map(async f=>[f,hash(await readFile(f))])));
  await writeFile(dir+'/result.json',JSON.stringify({passed:true,base,fingerprints,checks:['password-login-next','refresh','same-account-new-tab','reopened-context','refresh-deep-route','production-build-isolation','html-and-assets-after-build','desktop-phone'],productionBuild:build.stdout}));
  console.log('PASS production build leaves draft HTML/assets intact; login, refresh, new tabs and deep routes survive; 1280/390 layouts');
}finally{await browser.close();}
