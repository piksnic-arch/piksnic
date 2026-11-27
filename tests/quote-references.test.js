import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { quotationDefaults, setupHtml, editorHtml, applyPDFTemplate } from '../src/app/quote-controls.js';
import { applyReferenceTemplate, readLayerText, writeLayerText, syncReferencePricing } from '../src/app/quote-templates.js';
import { referenceQuoteHtml } from '../src/app/quote-document.js';
import { cleanQuote } from '../worker/index.js';
for(const kind of ['editorial','columns','minimal'])test(`reference ${kind}: editable layers survive validation; live bindings and deletion remain correct`,()=>{
  const d=quotationDefaults({name:'Example Studio'});d.client='Example couple';d.items=[{name:'Photography',description:'Edited originals',qty:1,rate:100000},{name:'Film',description:'Wedding film',qty:1,rate:50000},{name:'Albums',description:'Fine art albums',qty:2,rate:15000}];
  applyReferenceTemplate(d,kind);
  assert(d.layers.some(l=>l.type==='photo'));assert(d.layers.some(l=>l.binding==='item-price:0'));
  assert(d.layers.every(l=>l.id && l.page && Number.isFinite(l.x) && Number.isFinite(l.w)));
  const clean=cleanQuote(d);assert.equal(clean.canvas_template,kind);assert.equal(clean.layers.length,d.layers.length);
  const price=clean.layers.find(l=>l.binding==='item-price:0');assert.match(readLayerText(price,clean),/1,00,000/);
  clean.items[0].rate=250000;assert.match(readLayerText(price,clean),/2,50,000/);
  const brand=clean.layers.find(l=>l.binding==='studio');if(brand){writeLayerText(brand,clean,'My studio');assert.equal(clean.studio,'My studio');}
  const title=clean.layers.find(l=>l.page.startsWith('custom-quote-') && l.binding==='item-name:0');clean.layers=clean.layers.filter(l=>l.id!==title.id);
  const count=clean.layers.length;syncReferencePricing(clean);assert.equal(clean.layers.length,count,'Deleted template elements do not respawn');
  clean.items.push({name:'Extra coverage',qty:1,rate:5000});syncReferencePricing(clean);assert(clean.layers.some(l=>l.binding==='item-name:3'));
  const html=referenceQuoteHtml(clean,{});assert.match(html,/q-canvas-page/);assert.match(html,/data-layer/);assert(!html.includes('q-price-table'));
});
test('five templates keep both PDF designs selectable and preserve client/pricing when switching',()=>{
  const d=quotationDefaults({name:'My Studio'});d.client='Existing client';d.items[0].rate=123456;
  const setup=setupHtml(d);assert.equal((setup.match(/name="template"/g)||[]).length,5);
  const editor=editorHtml(d,1);assert.equal((editor.match(/data-preset="/g)||[]).length,2);assert.equal((editor.match(/data-reference-template="/g)||[]).length,3);
  for(const key of ['white','burgundy']){applyReferenceTemplate(d,'editorial');applyPDFTemplate(d,key);assert.equal(d.template,key);assert.equal(d.canvas_template,'pdf-'+key);assert.equal(d.client,'Existing client');assert.equal(d.items[0].rate,123456);assert(d.sections.includes('pricing'));assert.equal(cleanQuote(d).template,key);}
});
test('setup cards render all real pages per template without changing the source document',()=>{
  const d=quotationDefaults({name:'Studio <One>'}),before=structuredClone(d);
  const html=setupHtml(d);
  assert.equal((html.match(/class="q-template-preview"/g)||[]).length,5);
  const pages=(html.match(/class="q-template-sheet"/g)||[]).length;
  assert(pages>15);
  assert.equal((html.match(/<article class="quote-document/g)||[]).length,pages);
  assert.equal((html.match(/data-template-step=/g)||[]).length,10);
  assert(html.includes('/demo/wedding-walk.jpg'));
  assert(html.includes('Studio &lt;One&gt;'));
  assert(!html.includes('<i></i>'));
  assert.deepEqual(d,before);
});
test('both PDF templates fill all eight sample slots while keeping custom photographs',()=>{
  for(const key of ['white','burgundy']){
    const d=quotationDefaults();d.client='Sample client';applyPDFTemplate(d,key);
    assert.equal(d.photos.length,8);assert.equal(new Set(d.photos).size,8);
    for(const path of d.photos)assert(existsSync(new URL('../public'+path,import.meta.url)));
    const custom='/api/quote-images/'+'a'.repeat(48);d.photos[0]=custom;applyPDFTemplate(d,key);assert.equal(d.photos[0],custom);
    assert.deepEqual(cleanQuote(d).photos,d.photos);
    assert(referenceQuoteHtml(d,{}).includes('wedding-reception.jpg'));assert.equal(cleanQuote(d).canvas_template,'pdf-'+key);
  }
});
test('reference validation rejects arbitrary images, scripts and unrecognised bindings',()=>{
  const d=quotationDefaults();d.client='Test';applyReferenceTemplate(d,'editorial');
  d.layers[0].src='https://evil.example/file.svg';d.layers.push({id:'evil',page:'cover',type:'text',text:'<img onerror=alert(1)>',font:'bad;url(x)',binding:'__proto__',x:0,y:0,w:30,h:30});
  const clean=cleanQuote(d);assert(!clean.layers.some(l=>l.src?.startsWith('https:')));assert(!clean.layers.find(l=>l.id==='evil').binding);
  assert(referenceQuoteHtml(clean,{}).includes('&lt;img onerror=alert(1)&gt;'));
});
