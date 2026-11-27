import { api, esc, toast } from './ui.js';
import { fontOptions, applyPDFTemplate } from './quote-controls.js';
import { applyReferenceTemplate, readLayerText, writeLayerText } from './quote-templates.js';
const bound = (n, a, b) => Math.min(b, Math.max(a, n));
const uid = () => 'l-' + crypto.randomUUID().slice(0, 32);

// All measurements are in page-width units (100 = full page width), not screen pixels.
// The same document renders in preview, shared link and print without editor chrome.
export function quoteCanvas(view, getDocument, changed, upload, processing, renderExtras, renderItems) {
  const preview = view.querySelector('.quote-preview'), inspector = view.querySelector('[data-inspector]');
  if (!inspector) return { render() {} };
  let selected = null, slot = null, current = 'cover', drag = null;
  const doc = () => getDocument();
  const layer = () => (doc().layers || []).find(l => l.id === selected);
  const pages = () => [...preview.querySelectorAll('.q-page')];
  const activePage = () => pages().find(p => p.dataset.key === current) || pages()[0];
  const showInspector = () => {
    const l = layer();
    inspector.hidden = !l && slot === null;
    if (slot !== null) {
      inspector.innerHTML = `<div class="head-row"><b>Template photo ${slot+1}</b><button type="button" data-canvas="close" aria-label="Close photo controls">×</button></div><p class="small muted">Crop inside the template frame, or make this photo freely movable.</p>${range('Crop left / right','slot-x',doc().photo_adjust?.[slot]?.x ?? 50,0,100)}${range('Crop up / down','slot-y',doc().photo_adjust?.[slot]?.y ?? 50,0,100)}<div class="q-inline-btns"><button type="button" class="btn ghost sm" data-canvas="convert">Move & resize freely</button><button type="button" class="link" data-canvas="remove-slot">Remove photo</button></div>`;
      return;
    }
    if (!l) return;
    const priceBinding=l.binding?.match(/^item-price:(\d+)$/), priceItem=priceBinding?doc().items[+priceBinding[1]]:null;
    const calculated=['total','discount-value','tax-value'].includes(l.binding);
    inspector.innerHTML = `<div class="head-row"><b>${l.type==='text'?'Text box':l.type==='shape'?'Shape / rule':'Photograph'}</b><button type="button" data-canvas="close" aria-label="Close selection controls">×</button></div>
      <label class="field"><span>Page</span><select data-prop="page">${pages().map(p=>`<option value="${esc(p.dataset.key)}" ${p.dataset.key===l.page?'selected':''}>${esc(pageLabel(p))}</option>`).join('')}</select></label>
      ${l.type==='text'?`${priceItem?`<div class="grid2">${number('Rate','bound-rate',priceItem.rate,0,10000000,.01)}${number('Quantity','bound-qty',priceItem.qty,.01,10000,.01)}</div><p class="small muted">Linked to the service price. Totals update automatically.</p>`:''}${calculated?'<p class="small muted">Calculated from services, discount and tax. Edit those on the left.</p>':''}<label class="field" ${priceItem||calculated?'hidden':''}><span>Text</span><textarea rows="4" data-prop="text">${esc(readLayerText(l,doc()))}</textarea></label><label class="field"><span>Font</span><select data-prop="font">${fontOptions(l.font_role?doc()[l.font_role+'_font']||l.font:l.font)}</select></label><div class="grid2">${number('Font size','size',l.size,.5,20,.1)}${number('Line height','line',l.line,.8,3,.1)}${colour('Text colour','color',l.color)}${colour('Fill colour','bg',l.bg || '#ffffff')}</div><label class="q-toggle"><input type="checkbox" data-prop="transparent" ${!l.bg?'checked':''}> No fill</label><label class="field"><span>Alignment</span><select data-prop="align">${['left','center','right'].map(x=>`<option ${l.align===x?'selected':''}>${x}</option>`).join('')}</select></label><div class="q-inline-btns">${toggle('Bold','bold',l.bold)}${toggle('Italic','italic',l.italic)}${toggle('Uppercase','upper',l.upper)}</div>`:l.type==='shape'?`${colour('Fill','bg',l.bg||'#ffffff')}${colour('Outline','stroke',l.stroke||'#292623')}${number('Outline width','stroke_width',l.stroke_width||0,0,5,.1)}${shapeSelect(l,['rect','circle','torn'])}${range('Rounded corners','radius',l.radius,0,30)}`:`<label class="field"><span>Replace photo</span><input type="file" data-replace-layer accept="image/png,image/jpeg,image/webp"></label><label class="field"><span>Fit</span><select data-prop="fit"><option value="cover" ${l.fit==='cover'?'selected':''}>Fill frame (crop)</option><option value="contain" ${l.fit==='contain'?'selected':''}>Fit whole photo</option></select></label>${range('Crop left / right','fx',l.fx,0,100)}${range('Crop up / down','fy',l.fy,0,100)}${range('Zoom','zoom',l.zoom,100,400)}${range('Rounded corners','radius',l.radius,0,30)}${shapeSelect(l,['rect','arch','circle'])}<label class="q-toggle"><input type="checkbox" data-prop="mono" ${l.mono?'checked':''}> Black & white</label><label class="field"><span>Photo frame</span><select data-prop="frame">${[['','None'],['thin','White border'],['polaroid','Polaroid']].map(([v,n])=>`<option value="${v}" ${(l.frame||'')===v?'selected':''}>${n}</option>`).join('')}</select></label>`}
      <div class="grid2">${number('Left','x',l.x,-100,200,.5)}${number('Top','y',l.y,-100,300,.5)}${number('Width','w',l.w,2,200,.5)}${l.type!=='text'?number('Height','h',l.h,l.type==='shape'?.1:2,300,.1):''}</div>${range('Rotation','rotate',l.rotate,-180,180)}${range('Opacity','opacity',l.opacity,5,100)}<div class="q-inline-btns"><button type="button" class="btn ghost sm" data-canvas="back">Send back</button><button type="button" class="btn ghost sm" data-canvas="front">Bring front</button><button type="button" class="btn ghost sm" data-canvas="duplicate">Duplicate</button><button type="button" class="link" data-canvas="delete">Delete</button>${l.binding?'<button type="button" class="link" data-canvas="detach">Make independent text</button>':''}</div>`;
  };
  const pageLabel = p => doc().custom_sections?.find(x=>x.id===p.dataset.key)?.title || p.dataset.page;
  const select = (id, originalSlot=null) => { selected=id; slot=originalSlot; render(); showInspector(); };
  function render() {
    for (const p of pages()) p.classList.toggle('is-current', p === activePage());
    for (const el of preview.querySelectorAll('[data-layer]')) {
      const on = el.dataset.layer === selected;
      el.classList.toggle('is-selected', on);
      el.querySelector('.q-handle')?.remove();
      if(on) { const h=document.createElement('span'); h.className='q-handle'; h.dataset.resize='1'; h.setAttribute('aria-label','Resize selected element'); el.append(h); }
    }
    const elementPicker=view.querySelector('[data-layer-select]');
    if(elementPicker){elementPicker.innerHTML='<option value="">Select an element</option>'+(doc().layers||[]).filter(l=>l.page===activePage()?.dataset.key).sort((a,b)=>b.z-a.z).map(l=>`<option value="${l.id}" ${l.id===selected?'selected':''}>${esc(l.type==='text'?(readLayerText(l,doc()).slice(0,42)||'Text'):l.type==='shape'?'Shape / rule':'Photograph')}</option>`).join('');}
    const picker=view.querySelector('[data-page-select]');
    if(picker && !drag) { const i=pages().indexOf(activePage()); picker.value=String(Math.max(i,0)); }
  }
  const add = l => {
    doc().layers ||= [];
    if(doc().layers.length>=400) { toast('This quotation has reached 400 elements. Start another quotation for more.','bad'); return; }
    l.id=uid(); l.page=current; l.z=Math.max(0,...doc().layers.map(x=>x.z||0))+1;
    doc().layers.push(l); selected=l.id; slot=null; changed(); showInspector();
  };
  const newPhoto = src => ({type:'photo',src,x:12,y:24,w:48,h:48,fit:'cover',fx:50,fy:50,zoom:100,radius:0,opacity:100,rotate:0});
  view.querySelector('[data-layer-select]')?.addEventListener('change',e=>select(e.target.value||null));
  view.querySelectorAll('[data-reference-template]').forEach(b=>b.onclick=()=>{
    if(doc().canvas_template && !confirm('Replace the current page layout with this reference template? Client details and prices stay. Save first to keep a copy of your layout.'))return;
    applyReferenceTemplate(doc(),b.dataset.referenceTemplate);selected=null;slot=null;current='cover';renderExtras();
    for(const key of ['template','title_font','heading_font','body_font','ink','color','paper','text_color']){const input=view.querySelector(`[name="${key}"]`);if(input)input.value=doc()[key];}
    view.querySelectorAll('[data-reference-template]').forEach(x=>x.classList.toggle('on',x===b));view.querySelectorAll('[data-preset]').forEach(x=>x.classList.remove('on'));changed();showInspector();scrollCurrent();
  });
  view.querySelector('[data-add-shape]').onclick=()=>add({type:'shape',x:10,y:30,w:35,h:20,bg:doc().ink||'#292623',stroke:'',stroke_width:0,radius:0,shape:'rect',rotate:0,opacity:100});
  view.querySelector('[data-add-text]').onclick=()=>add({type:'text',text:'Your words here',x:12,y:24,w:65,h:18,font:'classic',size:4,color:doc().ink||'#292623',bg:'',align:'left',bold:false,italic:false,line:1.4,spacing:0,opacity:100,rotate:0});
  view.querySelector('[data-add-layer-photos]').onchange=async e=>{
    const files=[...e.target.files]; processing(1);
    try { for (const file of files) { const src=await upload(file); add(newPhoto(src)); } }
    catch(ex){toast(ex.message,'bad');}finally{processing(-1);e.target.value='';}
  };
  view.querySelectorAll('[data-add-blank]').forEach(b=>b.onclick=()=>{
    if(doc().custom_sections.length>=40){toast('This quotation has reached 40 custom pages.','bad');return;}
    const id='custom-'+crypto.randomUUID(); doc().custom_sections.push({id,kind:'blank',title:'',body:''});doc().sections.push(id);current=id;renderExtras();changed();showInspector();scrollCurrent();
  });
  view.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{
    if(doc().canvas_template && !confirm('Replace the current layout with this PDF template? Client details and prices stay. Save first to keep your current design.'))return;
    applyPDFTemplate(doc(),b.dataset.preset);selected=null;slot=null;current='cover';renderExtras();showInspector();
    view.querySelectorAll('[data-reference-template]').forEach(x=>x.classList.remove('on'));
    for(const key of ['template','title_font','heading_font','body_font','ink','color','paper','text_color']) {const input=view.querySelector(`[name="${key}"]`);if(input)input.value=doc()[key];}
    view.querySelectorAll('[data-preset]').forEach(x=>x.classList.toggle('on',x===b));changed();
  });
  const picker=view.querySelector('[data-page-select]');
  const scrollCurrent=()=>{const p=activePage();if(p)p.scrollIntoView({block:'start',behavior:'smooth'});};
  picker.addEventListener('change',()=>{current=pages()[Number(picker.value)]?.dataset.key||'cover';selected=null;slot=null;render();showInspector();scrollCurrent();});
  preview.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    const el=e.target.closest('[data-layer]');
    if(!el){
      const p=e.target.closest('.q-page'); if(p)current=p.dataset.key;
      const original=e.target.closest('img[data-slot]');select(null,original?Number(original.dataset.slot):null);return;
    }
    const p=el.closest('.q-page');current=p.dataset.key;selected=el.dataset.layer;slot=null;render();showInspector();
    const l=layer(); if(!l)return;
    e.preventDefault();const size=p.getBoundingClientRect().width;
    drag={id:e.pointerId,el,startX:e.clientX,startY:e.clientY,size,before:{...l},resize:!!e.target.closest('[data-resize]')};
    el.setPointerCapture(e.pointerId);
  });
  preview.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;const l=layer();if(!l)return;
    const dx=(e.clientX-drag.startX)/drag.size*100,dy=(e.clientY-drag.startY)/drag.size*100;
    if(drag.resize){l.w=bound(drag.before.w+dx,2,200);if(l.type!=='text')l.h=bound(drag.before.h+dy,l.type==='shape'?.1:2,300);}
    else {l.x=bound(drag.before.x+dx,-100,200);l.y=bound(drag.before.y+dy,-100,300);}
    const el=drag.el;el.style.left=l.x+'cqw';el.style.top=l.y+'cqw';el.style.width=l.w+'cqw';if(l.type!=='text')el.style.height=l.h+'cqw';
  });
  const endDrag=e=>{if(!drag||e.pointerId!==drag.id)return;drag=null;changed();showInspector();};
  preview.addEventListener('pointerup',endDrag);preview.addEventListener('pointercancel',endDrag);
  inspector.addEventListener('input',e=>{
    e.stopPropagation();const prop=e.target.dataset.prop;if(!prop)return;
    if(prop.startsWith('slot-')){doc().photo_adjust ||= [];doc().photo_adjust[slot] ||= {x:50,y:50};doc().photo_adjust[slot][prop.slice(5)]=Number(e.target.value);changed();return;}
    const l=layer();if(!l)return;
    const boundPrice=l.binding?.match(/^item-price:(\d+)$/);
    if(prop==='text')writeLayerText(l,doc(),e.target.value);
    else if(prop==='bound-rate'&&boundPrice)doc().items[+boundPrice[1]].rate=Math.max(0,Number(e.target.value)||0);
    else if(prop==='bound-qty'&&boundPrice)doc().items[+boundPrice[1]].qty=Math.max(.01,Number(e.target.value)||1);
    else if(prop==='transparent')l.bg=e.target.checked?'':'#ffffff';
    else l[prop]=e.target.type==='checkbox'?e.target.checked:['range','number'].includes(e.target.type)?Number(e.target.value):e.target.value;
    if(prop==='bound-rate'||prop==='bound-qty'||(prop==='text'&&l.binding?.startsWith('item-')))renderItems();
    if(prop==='text'&&l.binding){const input=view.querySelector(`[name="${l.binding}"]`);if(input)input.value=e.target.value;}
    if(prop==='text'&&/^(heading:|event-|delivery-|custom-)/.test(l.binding||''))renderExtras();
    if(prop==='font')delete l.font_role;
    if(prop==='page')current=l.page;
    changed();
  });
  inspector.addEventListener('change',async e=>{
    e.stopPropagation();if(!e.target.matches('[data-replace-layer]')||!e.target.files.length)return;
    const l=layer();if(!l)return;processing(1);try{l.src=await upload(e.target.files[0]);if(Number.isInteger(l.photo_slot)){if(l.photo_slot===8)doc().logo=l.src;else doc().photos[l.photo_slot]=l.src;}changed();}catch(ex){toast(ex.message,'bad');}finally{processing(-1);}
  });
  inspector.addEventListener('click',e=>{
    const a=e.target.closest('[data-canvas]')?.dataset.canvas;if(!a)return;e.preventDefault();e.stopPropagation();
    if(a==='close'){select(null);return;}
    if(a==='remove-slot'){doc().photos[slot]='';slot=null;changed();showInspector();return;}
    if(a==='convert'){
      const img=activePage()?.querySelector(`img[data-slot="${slot}"]`);if(!img)return;
      const r=img.getBoundingClientRect(),p=activePage().getBoundingClientRect(),src=doc().photos[slot];
      doc().photos[slot]='';slot=null;add({...newPhoto(src),x:(r.left-p.left)/p.width*100,y:(r.top-p.top)/p.width*100,w:r.width/p.width*100,h:r.height/p.width*100});return;
    }
    const l=layer();if(!l)return;
    if(a==='detach'){l.text=readLayerText(l,doc());delete l.binding;}
    if(a==='duplicate'){const clone={...l,x:l.x+3,y:l.y+3,text:readLayerText(l,doc())};delete clone.binding;delete clone.photo_slot;delete clone.logo_fallback;delete clone.visibility;add(clone);}
    if(a==='delete'){doc().layers=doc().layers.filter(x=>x.id!==l.id);select(null);}
    if(a==='front')l.z=Math.max(...doc().layers.map(x=>x.z||0))+1;
    if(a==='back') {doc().layers.filter(x=>x.page===l.page).sort((a,b)=>a.z-b.z).forEach((x,i)=>x.z=i+2);l.z=1;}
    changed();showInspector();
  });
  return { render };
}
function shapeSelect(l,keys){return `<label class="field"><span>Shape</span><select data-prop="shape">${keys.map(k=>`<option ${l.shape===k?'selected':''}>${k}</option>`).join('')}</select></label>`;}
function number(label,key,value,min,max,step=1){return `<label class="field"><span>${label}</span><input type="number" data-prop="${key}" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;}
function range(label,key,value,min,max){return `<label class="field"><span>${label}</span><input type="range" data-prop="${key}" value="${value}" min="${min}" max="${max}"></label>`;}
function colour(label,key,value){return `<label class="field"><span>${label}</span><input type="color" data-prop="${key}" value="${value}"></label>`;}
function toggle(label,key,on){return `<label class="q-toggle"><input type="checkbox" data-prop="${key}" ${on?'checked':''}> ${label}</label>`;}
