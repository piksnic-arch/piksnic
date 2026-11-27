import { api, esc, field, toast, copyText, today } from '../ui.js';
import { session } from '../main.js';
import { markSaved, markUnsaved, holdUpdates } from '../updates.js';
import { quoteCanvas } from '../quote-canvas.js';
import { applyReferenceTemplate, syncReferencePricing } from '../quote-templates.js';
import { enablePDFEditing, isPDFCanvas, syncPDFLayout } from '../quote-pdf.js';
import { referenceQuoteHtml } from '../quote-document.js';
import { quotationDefaults, setupHtml, editorHtml, eventFields, deliverableFields, sectionFields, customFields, applyPDFTemplate } from '../quote-controls.js';

export function quoteTotals(d) {
  const subtotal = d.items.reduce((s,x) => s + Math.round(x.qty * x.rate * 100), 0);
  const discount = Math.min(subtotal, Math.round(d.discount * 100));
  const tax = Math.round((subtotal - discount) * d.tax / 100);
  return { subtotal:subtotal/100, discount:discount/100, tax:tax/100, total:(subtotal-discount+tax)/100 };
}
const money = (d,v) => new Intl.NumberFormat('en-IN',{style:'currency',currency:d.currency || 'INR',maximumFractionDigits:2}).format(v);
export function quoteHtml(d) {
  const t = quoteTotals(d);
  if (d.template) return referenceQuoteHtml(d,t);
  return `<article class="quote-paper ${d.font === 'modern' ? 'quote-modern' : ''} ${d.layout === 'minimal' ? 'quote-minimal' : ''}" style="--quote-color:${/^#[a-f\d]{6}$/i.test(d.color) ? d.color : '#5e1d18'}">
    <header class="quote-brand">${d.logo ? `<img src="${esc(d.logo)}" alt="Studio logo">` : ''}<div><b>${esc(d.studio)}</b><p>${esc(d.contact)}</p></div><span>${esc(d.number)}</span></header>
    <p class="eyebrow">A proposal, made for you</p><h1>${esc(d.title)}</h1><p class="quote-intro">${esc(d.intro)}</p>
    <div class="quote-details"><div><small>PREPARED FOR</small><b>${esc(d.client)}</b><p>${esc([d.email,d.phone].filter(Boolean).join(' · '))}</p></div><div><small>THE OCCASION</small><b>${esc(d.event)}</b><p>${esc([d.date,d.venue].filter(Boolean).join(' · '))}</p>${d.valid_until ? `<p>Valid until ${esc(d.valid_until)}</p>` : ''}</div></div>
    ${d.photos?.length ? `<div class="quote-photos">${d.photos.map(p => `<img src="${esc(p)}" alt="Portfolio photograph">`).join('')}</div>` : ''}
    <table class="quote-pricing"><thead><tr><th>Service & deliverables</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${d.items.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.qty)}</td><td>${esc(money(d,x.rate))}</td><td>${esc(money(d,x.qty*x.rate))}</td></tr>`).join('')}</tbody></table>
    <div class="quote-totals"><p><span>Subtotal</span><b>${esc(money(d,t.subtotal))}</b></p>${t.discount ? `<p><span>Discount</span><b>−${esc(money(d,t.discount))}</b></p>` : ''}<p><span>Tax (${esc(d.tax)}%)</span><b>${esc(money(d,t.tax))}</b></p><p class="quote-grand"><span>Total</span><b>${esc(money(d,t.total))}</b></p></div>
    ${d.terms ? `<section class="quote-terms"><h3>Terms & next steps</h3><p>${esc(d.terms)}</p></section>` : ''}<footer>${esc(d.footer)}</footer></article>`;
}
function printQuote(d) {
  const frame = document.createElement('iframe');
  frame.className = 'quote-print-frame'; document.body.append(frame);
  const doc = frame.contentDocument;
  doc.open(); doc.write(`<!doctype html><html><head><title>${esc(d.number || 'Quotation')} — ${esc(d.client)}</title>${[...document.querySelectorAll('link[rel=stylesheet],style')].map(x=>x.outerHTML).join('')}</head>${d.template?'<style>@page{size:A4;margin:0}</style>':''}<body class="quote-print ${d.template?'q-reference-print':''}">${quoteHtml(d)}</body></html>`); doc.close();
  Promise.all([...doc.images].map(i=>i.decode().catch(()=>{}))).then(async()=>{
    await doc.fonts.ready;
    frame.contentWindow.focus(); frame.contentWindow.print();
    setTimeout(()=>frame.remove(),60000);
  });
}
export async function sharedQuotePage(root,token) {
  document.body.className = 'glass';
  try {
    const {document:d} = await api('/q/'+token);
    root.innerHTML = `<main class="quote-public"><div class="head-row no-print"><span class="eyebrow">${esc(d.studio)} · Quotation</span><button class="btn dark" data-print>Download PDF</button></div>${quoteHtml(d)}<p class="muted small no-print">Use “Save as PDF” in the print window. Delivered with piksnic.</p></main>`;
    root.querySelector('[data-print]').onclick = () => printQuote(d);
  } catch(e) { root.innerHTML = `<main class="center-page"><h1 class="display">Quotation unavailable</h1><p>${esc(e.message)}</p></main>`; }
}
const defaults = () => quotationDefaults(session.studio || {});
export async function quotationsView(view,id,initial,{demo=false}={}) {
  if (!id) {
    const rows = await api('/quotations');
    view.innerHTML = `<div class="pad"><div class="head-row"><div><a class="link" href="/studio/my-studio" data-link>My Studio</a><h1 class="display">Quotations</h1></div><a class="btn dark" href="/studio/quotations/new" data-link>+ New quotation</a></div><p class="lead muted">A thoughtful proposal. Your photos, your brand, your pricing.</p>${rows.length ? `<ul class="rows">${rows.map(q=>`<li><a class="row" href="/studio/quotations/${q.id}" data-link><span class="grow"><b>${esc(q.document.client)}</b><small>${esc(q.document.number)} · ${esc(q.document.event)}</small></span><span>${esc(money(q.document,quoteTotals(q.document).total))}</span><span class="muted small">${q.shared ? 'Shared' : 'Private'}</span></a></li>`).join('')}</ul>` : `<section class="card tool-empty"><h2 class="display">Make a beautiful first impression.</h2><p class="muted">Create your first quotation, then send your client a private link or a PDF.</p><a class="btn ghost" href="/studio/quotations/new" data-link>Create quotation</a></section>`}</div>`;
    return;
  }
  if (id === 'new' && !initial) {
    const d=defaults(); view.innerHTML=setupHtml(d);
    view.querySelectorAll('[data-template-browser]').forEach(browser=>{
      let current=0;
      const pages=[...browser.querySelectorAll('[data-template-page]')];
      browser.querySelectorAll('[data-template-step]').forEach(button=>button.onclick=()=>{
        pages[current].hidden=true;
        current=(current+Number(button.dataset.templateStep)+pages.length)%pages.length;
        pages[current].hidden=false;
        browser.querySelector('[data-template-counter]').textContent=`${current+1}/${pages.length}`;
      });
    });
    view.querySelector('[data-setup]').onsubmit=e=>{
      e.preventDefault(); const form=e.currentTarget;
      if(!form.reportValidity())return;
      const values=Object.fromEntries(new FormData(form));
      if(!values.client.trim() || !values.studio.trim() || !values.event.trim() || !Number.isFinite(Number(values.amount)) || Number(values.amount)<0){view.querySelector('[data-setup-error]').textContent='Please add client, studio, event and a valid package amount.';return;}
      Object.assign(d,{client:values.client.trim(),studio:values.studio.trim(),event:values.event.trim(),date:values.date,venue:values.venue.trim()});
      if(values.template.startsWith('ref-'))applyReferenceTemplate(d,values.template.slice(4));else applyPDFTemplate(d,values.template);
      d.items[0].rate=Number(values.amount);
      d.events=[{name:d.event,date:d.date,venue:d.venue,guests:'',photo:2,video:2,drone:0,assistants:0}];
      quotationsView(view,'new',d);
    };
    return;
  }
  let savedId = id === 'new' ? null : Number(id), shared = false, dirty = false;
  let d = initial || defaults();
  if (savedId) { const r = await api('/quotations/'+savedId); d = r.document; shared = r.shared; }
  if(d.template){d.layers ||= [];d.page_bg ||= {};d.photo_adjust ||= [];d.custom_sections ||= [];d.events ||= [];d.deliverables ||= [];d.headings ||= {};d.ink ||= '#292623';d.title_font ||= d.font==='modern'?'arial':'classic';d.heading_font ||= 'arial';d.body_font ||= 'arial';}
  const upgradedPDF=d.template&&!d.canvas_template;
  if(upgradedPDF){enablePDFEditing(d);dirty=true;}
  const input = (label,key,type='text') => field(label,key,{value:d[key],type});
  view.innerHTML = d.template ? editorHtml(d,savedId) : `<div class="pad quote-workspace"><div class="head-row"><div><a class="link" href="/studio/quotations" data-link>All quotations</a><h1 class="display">Make it <em>yours.</em></h1></div><div class="btns"><span class="small muted" data-save-state>${savedId ? 'Saved' : 'Unsaved draft'}</span><button class="btn ghost" data-pdf>Download PDF</button><button class="btn ghost" data-share>Share</button><button class="btn dark" data-save>Save quotation</button></div></div>
    <div class="quote-builder"><form class="quote-editor"><details open><summary>Client & event</summary><div class="grid2">${input('Client name *','client')}${input('Email','email','email')}${input('Phone','phone','tel')}${input('Event','event')}${input('Event date','date','date')}${input('Venue / location','venue')}${input('Quotation number','number')}${input('Valid until','valid_until','date')}</div></details>
    <details open><summary>Services & pricing</summary><div data-items></div><button type="button" class="btn ghost sm" data-add>+ Add service</button><div class="grid2">${input('Discount (amount)','discount','number')}${input('Tax (%)','tax','number')}<label class="field"><span>Currency</span><select name="currency">${['INR','USD','EUR','GBP','AED'].map(x=>`<option ${d.currency===x?'selected':''}>${x}</option>`).join('')}</select></label></div></details>
    <details><summary>Brand & design</summary>${input('Studio name','studio')}${input('Contact / address','contact')}${input('Accent colour','color','color')}<div class="grid2"><label class="field"><span>Typography</span><select name="font"><option value="classic">Classic serif</option><option value="modern" ${d.font==='modern'?'selected':''}>Modern sans</option></select></label><label class="field"><span>Layout</span><select name="layout"><option value="editorial">Editorial</option><option value="minimal" ${d.layout==='minimal'?'selected':''}>Minimal</option></select></label></div><label class="field"><span>Studio logo</span><input type="file" accept="image/png,image/jpeg,image/webp" data-logo></label><button type="button" class="link" data-clear-logo>Remove logo</button><label class="field"><span>Portfolio photos (up to 3)</span><input type="file" accept="image/png,image/jpeg,image/webp" multiple data-photos></label><button type="button" class="link" data-clear-photos>Remove photos</button></details>
    <details><summary>Words & terms</summary>${input('Headline *','title')}${['intro','terms','footer'].map(k=>`<label class="field"><span>${{intro:'Introduction',terms:'Terms & next steps',footer:'Closing line'}[k]}</span><textarea name="${k}" rows="5">${esc(d[k])}</textarea></label>`).join('')}</details><p class="form-error" role="alert" data-error></p></form><div class="quote-preview" aria-label="Quotation preview"></div></div><p class="small muted">PDF opens your browser’s print window. Choose “Save as PDF”. Sharing makes client details visible to anyone with the link; you can turn it off.</p></div>`;
  const form = view.querySelector('form'), preview = view.querySelector('.quote-preview');
  let canvas;
  const updatePreview = () => {
    if(syncReferencePricing(d)||syncPDFLayout(d))renderExtras();
    const top=window.scrollY,left=window.scrollX; preview.innerHTML=quoteHtml(d);
    window.scrollTo({top,left,behavior:'instant'});
    const select=view.querySelector('[data-page-select]');
    if(select){const value=select.value;select.innerHTML=[...preview.querySelectorAll('.q-page')].map((p,i)=>`<option value="${i}">${i+1} · ${esc(d.custom_sections?.find(x=>x.id===p.dataset.key)?.title || p.dataset.page)}</option>`).join('');select.value=value || '0';}
    canvas?.render();
  };
  if (!savedId||upgradedPDF) markUnsaved(view);
  if(upgradedPDF&&savedId)view.querySelector('[data-save-state]').textContent='Editable layout ready · save to keep';
  const changed = () => { markUnsaved(view); dirty = true; view.querySelector('[data-save-state]').textContent = 'Unsaved changes'; updatePreview(); };
  const renderExtras = () => {
    if(!d.template)return;
    view.querySelector('[data-events]').innerHTML=eventFields(d);
    view.querySelector('[data-deliverables]').innerHTML=deliverableFields(d);
    view.querySelector('[data-sections]').innerHTML=sectionFields(d);
    view.querySelector('[data-custom-sections]').innerHTML=customFields(d);
  };
  const renderItems = () => {
    view.querySelector('[data-items]').innerHTML = d.items.map((x,i)=>`<div class="quote-item" data-item="${i}"><label class="field"><span>Service / deliverables</span><input data-key="name" value="${esc(x.name)}" aria-label="Service ${i+1}"></label>${d.template?`<label class="field"><span>Service description</span><textarea data-key="description" rows="2">${esc(x.description||'')}</textarea></label>`:''}<div class="quote-item-numbers"><label class="field"><span>Qty</span><input type="number" min="0.01" step="0.01" data-key="qty" value="${x.qty}"></label><label class="field"><span>Rate</span><input type="number" min="0" step="0.01" data-key="rate" value="${x.rate}"></label><button type="button" data-remove="${i}" aria-label="Remove service ${i+1}">×</button></div></div>`).join('');
  };
  renderItems(); renderExtras(); updatePreview();
  view.querySelectorAll('[data-pane]').forEach(btn=>btn.onclick=()=>{view.querySelector('.quote-workspace').classList.toggle('q-show-preview',btn.dataset.pane==='preview');view.querySelectorAll('[data-pane]').forEach(b=>b.classList.toggle('on',b===btn));});
  form.oninput = e => {
    if (e.target.type === 'file' || e.target.closest('[data-inspector]')) return;
    const item = e.target.closest('[data-item]'), event=e.target.closest('[data-event]'), delivery=e.target.closest('[data-deliverable]'), custom=e.target.closest('[data-custom]');
    if (item) { const key=e.target.dataset.key; d.items[+item.dataset.item][key]=['name','description'].includes(key)?e.target.value:Math.max(0,Number(e.target.value)||0); }
    else if(event && e.target.dataset.key){const key=e.target.dataset.key;d.events[+event.dataset.event][key]=['name','date','venue'].includes(key)?e.target.value:Math.max(0,Number(e.target.value)||0);}
    else if(delivery && e.target.dataset.key)d.deliverables[+delivery.dataset.deliverable][e.target.dataset.key]=e.target.value;
    else if(custom && e.target.dataset.key)d.custom_sections[+custom.dataset.custom][e.target.dataset.key]=e.target.value;
    else if(e.target.dataset.pageBg){d.page_bg[e.target.dataset.pageBg]=e.target.value;}
    else if(e.target.dataset.heading)d.headings[e.target.dataset.heading]=e.target.value;
    else if(e.target.dataset.section){const key=e.target.dataset.section;d.sections=d.sections.filter(k=>k!==key);if(e.target.checked)d.sections.push(key);renderExtras();}
    else if (e.target.name) {
      const key=e.target.name,old=d[key];
      if(isPDFCanvas(d)&&key==='template'&&old!==e.target.value){
        const dark=e.target.value==='burgundy';d.canvas_template='pdf-'+e.target.value;
        for(const p of Object.keys(d.page_bg))if(!['cover','terms'].includes(p)&&d.page_bg[p]===(dark?d.paper:d.color))d.page_bg[p]=dark?d.color:d.paper;
        for(const l of d.layers)if(!['cover','terms'].includes(l.page)){
          if(l.color===(dark?d.ink:d.text_color))l.color=dark?d.text_color:d.ink;
          if(l.type==='shape'&&l.bg===(dark?d.ink:d.text_color))l.bg=dark?d.text_color:d.ink;
        }
        view.querySelectorAll('[data-preset]').forEach(b=>b.classList.toggle('on',b.dataset.preset===e.target.value));
      }
      if(d.canvas_template && ['ink','text_color'].includes(key))for(const l of d.layers)if(l.color===old)l.color=e.target.value;
      if(d.canvas_template && ['paper','color'].includes(key))for(const p of Object.keys(d.page_bg))if(d.page_bg[p]===old)d.page_bg[p]=e.target.value;
      d[key]=e.target.type==='checkbox'?e.target.checked:['tax','discount','image_y','text_size'].includes(key)?Math.max(0,Number(e.target.value)||0):e.target.value;
    }
    changed();
  };
  form.onsubmit = e => e.preventDefault();
  form.onclick = e => {
    const remove = e.target.closest('[data-remove]');
    if (remove) { d.items.splice(+remove.dataset.remove,1); renderItems(); changed(); }
    if(!d.template)return;
    const removeEvent=e.target.closest('[data-remove-event]'),removeDelivery=e.target.closest('[data-remove-deliverable]'),move=e.target.closest('[data-move-section]'),removeCustom=e.target.closest('[data-remove-custom]');
    if(removeEvent)d.events.splice(+removeEvent.dataset.removeEvent,1);
    if(removeDelivery)d.deliverables.splice(+removeDelivery.dataset.removeDeliverable,1);
    if(removeCustom){const [removed]=d.custom_sections.splice(+removeCustom.dataset.removeCustom,1);d.sections=d.sections.filter(k=>k!==removed.id);}
    if(move){const i=d.sections.indexOf(move.dataset.moveSection),j=i+Number(move.dataset.direction);if(j>=0 && j<d.sections.length)[d.sections[i],d.sections[j]]=[d.sections[j],d.sections[i]];}
    if(removeEvent || removeDelivery || move || removeCustom){renderExtras();changed();}
  };
  if(d.template){
    view.querySelector('[data-add-event]').onclick=()=>{if(d.events.length>=18)return;d.events.push({name:'',date:d.date,venue:d.venue,guests:'',photo:2,video:2,drone:0,assistants:0});renderExtras();changed();};
    view.querySelector('[data-add-deliverable]').onclick=()=>{if(d.deliverables.length>=12)return;d.deliverables.push({title:'',description:''});renderExtras();changed();};
    view.querySelector('[data-add-section]').onclick=()=>{if(d.custom_sections.length>=40)return;const id='custom-'+crypto.randomUUID();d.custom_sections.push({id,title:'Additional information',body:''});d.sections.push(id);renderExtras();changed();};
  }
  view.querySelector('[data-add]').onclick = () => { if (d.items.length>=60) return; d.items.push({name:'',qty:1,rate:0}); renderItems(); changed(); };
  let imageReads=0, releaseImages;
  const processing=delta=>{
    if(delta>0 && imageReads===0)releaseImages=holdUpdates();
    imageReads+=delta;
    if(imageReads===0){releaseImages?.();releaseImages=null;}
    view.querySelectorAll('[data-save],[data-share],[data-pdf]').forEach(b=>b.disabled=imageReads>0 || (demo && b.matches('[data-share]')));
    view.querySelector('[data-save-state]').textContent=imageReads?'Processing photographs…':dirty?'Unsaved changes':savedId?'Saved':'Unsaved draft';
  };
  const uploadImage=async file=>{
    const data=await readImage(file);
    return d.template&&!demo?(await api('/quotations/images',{method:'POST',body:{data}})).url:data;
  };
  const photoLabels=['Cover','Studio story','Events / deliverable 1','Deliverable 2','Deliverable 3','Deliverable 4','Terms background','Closing'];
  const renderPhotos=()=>{
    const slots=view.querySelector('[data-photo-slots]');if(!slots)return;
    slots.innerHTML=photoLabels.map((label,i)=>`<div class="q-photo-slot">${d.photos[i]?`<img src="${esc(d.photos[i])}" alt="${label}">`:'<span class="q-photo-empty"></span>'}<label><span>${label}</span><input type="file" accept="image/png,image/jpeg,image/webp" data-slot="${i}"></label>${d.photos[i]?`<button type="button" data-clear-slot="${i}" aria-label="Remove ${label} photo">×</button>`:''}</div>`).join('');
    slots.onchange=async e=>{if(e.target.dataset.slot===undefined || !e.target.files.length)return;const index=+e.target.dataset.slot,file=e.target.files[0];processing(1);try{d.photos[index]=await uploadImage(file);renderPhotos();changed();}catch(ex){toast(ex.message,'bad');}finally{processing(-1);}};
    slots.onclick=e=>{const b=e.target.closest('[data-clear-slot]');if(b){d.photos[+b.dataset.clearSlot]='';renderPhotos();changed();}};
  };
  renderPhotos();
  for (const key of ['logo','photos']) {
    view.querySelector('[data-'+key+']').onchange = async e => {
      processing(1);
      try {
        const images = await Promise.all([...e.target.files].slice(0,key==='logo'?1:d.template?8:3).map(uploadImage));
        d[key] = key==='logo' ? images[0] || '' : images; renderPhotos(); changed();
      } catch(ex) { toast(ex.message,'bad'); } finally { processing(-1); }
    };
    const clear=view.querySelector('[data-clear-'+key+']');
    if(clear)clear.onclick = () => { d[key] = key==='logo'?'':[]; renderPhotos(); changed(); };
  }
  if(d.template){canvas=quoteCanvas(view,()=>d,changed,uploadImage,processing,renderExtras,renderItems);canvas.render();}
  if(demo){const shareButton=view.querySelector('[data-share]');shareButton.disabled=true;shareButton.title='Sign in to share a real quotation';view.querySelector('[data-save]').textContent='Save demo';}
  const save = async () => {
    if(demo){try{localStorage.setItem('piksnic-quotation-playground',JSON.stringify(d));}catch{throw new Error('The demo browser storage is full. Use your studio account to save more photos.');}dirty=false;view.querySelector('[data-save-state]').textContent='Saved in this browser';markSaved(view);return;}
    if(new TextEncoder().encode(JSON.stringify(d)).length>1850000)throw new Error('These photographs are too large together. Remove a photo or use smaller images.');
    const r = await api('/quotations'+(savedId?'/'+savedId:''),{method:savedId?'PUT':'POST',body:d});
    savedId = r.id; d=r.document; dirty=false;
    history.replaceState({},'','/studio/quotations/'+savedId);
    view.querySelector('[data-save-state]').textContent='Saved'; updatePreview(); markSaved(view);
  };
  const action = fn => async e => { const btn=e.currentTarget; btn.disabled=true; view.querySelector('[data-error]').textContent=''; try { await fn(); } catch(ex) { view.querySelector('[data-error]').textContent=ex.message; toast(ex.message,'bad'); } finally {btn.disabled=false;} };
  view.querySelector('[data-save]').onclick = action(async()=>{await save();toast('Quotation saved');});
  view.querySelector('[data-pdf]').onclick = action(async()=>{await save();printQuote(d);});
  view.querySelector('[data-share]').onclick = action(async()=>{
    await save();
    const {modal} = await import('../ui.js');
    modal({title:'Share quotation',html:`<p>Anyone with the link can see this quotation and its client details.</p><p class="muted">Creating a new link replaces any previous link.</p><label class="field"><span>Sharing</span><select name="enabled"><option value="yes">Create a client link</option><option value="no">Turn sharing off</option></select></label><p data-share-result role="status"></p>`,submitLabel:'Apply',onSubmit:async(values,el)=>{
      const r = await api('/quotations/'+savedId+'/share',{method:'POST',body:{enabled:values.enabled==='yes'}});
      shared=!!r.url;
      const target=el.querySelector('[data-share-result]');
      if (r.url) { const url=location.origin+r.url; target.innerHTML=`<a href="${esc(url)}" target="_blank" rel="noopener">Open client quotation</a><br><input readonly aria-label="Client quotation link" value="${esc(url)}"><button type="button" class="btn ghost sm" data-copy>Copy link</button>`; target.querySelector('[data-copy]').onclick=()=>copyText(url); }
      else target.textContent='Sharing is off. Previous links no longer work.';
      return false;
    }});
  });
}
async function readImage(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>20*1024*1024) throw new Error('Choose a JPG, PNG or WebP image under 20 MB.');
  const bitmap = await createImageBitmap(file), scale=Math.min(1,1000/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas'); canvas.width=Math.round(bitmap.width*scale); canvas.height=Math.round(bitmap.height*scale);
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height); bitmap.close();
  const result=canvas.toDataURL(file.type==='image/png'?'image/png':'image/jpeg',0.75);
  if (result.length>250000) throw new Error('This image is too detailed. Choose a smaller logo or photo.');
  return result;
}
