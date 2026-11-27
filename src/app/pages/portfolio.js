import { api, esc } from '../ui.js';
import { photoBitmap } from '../photo-input.js';
import { session } from '../main.js';
import { markUnsaved, markSaved } from '../updates.js';
import { portfolioTemplates, templateGallery, templatePreview } from '../portfolio-templates.js';

export async function portfolioView(view) {
  const result = await api('/portfolio');
  if (!view.isConnected) return;
  const d = result.document || { title: session.studio?.name || 'Your studio', tagline: 'Stories worth remembering', about: '', contact: '', layout: 'editorial', font: 'classic', color: '#59433b', background: '#faf7f2', photos: [] };
  Object.assign(d, { eyebrow: d.eyebrow ?? 'PHOTOGRAPHY & STORIES', about_heading: d.about_heading ?? 'Our story', gallery_heading: d.gallery_heading ?? 'Selected work', show_about: d.show_about !== false, show_gallery: d.show_gallery !== false });
  d.photo_adjust = d.photos.map((_, i) => ({ x: d.photo_adjust?.[i]?.x ?? 50, y: d.photo_adjust?.[i]?.y ?? 50, zoom: d.photo_adjust?.[i]?.zoom ?? 100 }));
  d.section_order = Array.isArray(d.section_order) && d.section_order.length === 2 && new Set(d.section_order).size === 2 && d.section_order.every(x => ['about','gallery'].includes(x)) ? d.section_order : ['gallery','about'];
  d.hero_align ||= 'center'; d.hero_size ||= 100;
  const options = (values, selected) => values.map(([v,label]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${label}</option>`).join('');
  view.innerHTML = `<div class="pad"><div class="head-row"><div><a class="link" href="/studio/my-studio" data-link>My Studio</a><h1 class="display">Portfolio editor</h1></div><div class="btns"><span class="small muted" data-state>Saved</span><button class="btn ghost" data-refresh>Refresh preview</button><button class="btn dark" data-save>Save changes</button></div></div><p class="muted">Build a private draft of your portfolio. Save your changes before leaving.</p>${templateGallery()}<div class="portfolio-workspace" id="portfolio-editor"><form class="portfolio-controls"><label class="field"><span>Studio name</span><input name="title" value="${esc(d.title)}" maxlength="200"></label><label class="field"><span>Headline</span><input name="tagline" value="${esc(d.tagline)}" maxlength="500"></label><label class="field"><span>Small heading</span><input name="eyebrow" value="${esc(d.eyebrow)}" maxlength="120"></label><label class="field"><span>Gallery heading</span><input name="gallery_heading" value="${esc(d.gallery_heading)}" maxlength="120"></label><label class="field"><span>About heading</span><input name="about_heading" value="${esc(d.about_heading)}" maxlength="120"></label><label class="field"><span>About</span><textarea name="about" rows="5" maxlength="4000">${esc(d.about)}</textarea></label><label class="field"><span>Contact</span><input name="contact" value="${esc(d.contact)}" maxlength="300"></label><label class="field"><span>Layout</span><select name="layout">${options([['truth','01 · Honest editorial'],['adventure','02 · Adventure stories'],['filmstrip','03 · Filmstrip'],['north','04 · Cinematic weddings'],['portrait','05 · Quiet portrait'],['stories','06 · Featured stories'],['floral','07 · Floral mosaic'],['wedding','08 · Wedding gallery'],['evora','09 · Classic weddings'],['masonry','10 · Portrait masonry'],['editorial','Original editorial'],['grid','Original grid'],['minimal','Original minimal']],d.layout)}</select></label><label class="field"><span>Typography</span><select name="font">${options([['classic','Classic serif'],['modern','Modern sans'],['editorial-serif','Editorial serif'],['geometric','Geometric sans'],['humanist','Humanist sans'],['typewriter','Typewriter']],d.font)}</select></label><label class="field"><span>Headline alignment</span><select name="hero_align">${options([['left','Left'],['center','Centre'],['right','Right']],d.hero_align)}</select></label><label class="field"><span>Headline size</span><input type="range" name="hero_size" min="70" max="150" value="${esc(d.hero_size)}"></label><label class="field"><span>Section order</span><select name="section_order"><option value="gallery,about" ${d.section_order[0] === 'gallery' ? 'selected' : ''}>Gallery, then about</option><option value="about,gallery" ${d.section_order[0] === 'about' ? 'selected' : ''}>About, then gallery</option></select></label><label class="field"><span>Text colour</span><input type="color" name="color" value="${esc(d.color)}"></label><label class="field"><span>Background colour</span><input type="color" name="background" value="${esc(d.background)}"></label><label class="field"><span>Add photos (up to 6)</span><input type="file" accept="image/*" multiple data-photos></label><div data-photo-list></div><label><input type="checkbox" name="show_gallery" ${d.show_gallery?'checked':''}> Show gallery section</label><br><label><input type="checkbox" name="show_about" ${d.show_about?'checked':''}> Show about section</label><p class="form-error" role="alert" data-error></p></form><div class="portfolio-preview" aria-label="Portfolio preview"></div></div></div>`;
  const form = view.querySelector('form'), preview = view.querySelector('.portfolio-preview'), state = view.querySelector('[data-state]'), error = view.querySelector('[data-error]');
  let dirty = false, saving = false, previewedTemplate = null;
  const dialog = view.querySelector('.portfolio-template-dialog');
  const chooseTemplate = id => {
    if (!portfolioTemplates.some(t => t[0] === id)) return;
    d.layout = id; form.elements.layout.value = id; changed(); render();
    if (dialog.open) dialog.close();
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  view.querySelectorAll('[data-template-preview]').forEach(button => button.onclick = () => {
    const t = portfolioTemplates.find(t => t[0] === button.dataset.templatePreview);
    if (!t) return;
    previewedTemplate = t[0]; dialog.querySelector('[data-template-name]').textContent = t[1];
    dialog.querySelector('[data-template-body]').innerHTML = templatePreview(t[0], t[1]);
    dialog.showModal();
  });
  view.querySelectorAll('[data-template-choose]').forEach(button => button.onclick = () => chooseTemplate(button.dataset.templateChoose));
  dialog.querySelector('[data-template-close]').onclick = () => dialog.close();
  dialog.querySelector('[data-template-apply]').onclick = () => chooseTemplate(previewedTemplate);
  const changed = () => { dirty = true; state.textContent = 'Unsaved changes'; markUnsaved(form); };
  const render = () => {
    const sections = {
      gallery: d.show_gallery ? `<section class="portfolio-gallery"><h2>${esc(d.gallery_heading)}</h2><div class="portfolio-images">${d.photos.map((p,i)=>{const a=d.photo_adjust[i] || {x:50,y:50,zoom:100}; return `<img src="${esc(p)}" alt="Portfolio photo ${i+1}" style="object-position:${a.x}% ${a.y}%;object-fit:cover;clip-path:inset(${(a.zoom-100)/(2*a.zoom)*100}%);transform:scale(${a.zoom/100})">`;}).join('')}</div>${d.photos.length ? '' : '<p class="portfolio-placeholder">Add your photos to see your work here.</p>'}</section>` : '',
      about: d.show_about ? `<section class="portfolio-about"><h2>${esc(d.about_heading)}</h2><p>${esc(d.about)}</p><p>${esc(d.contact)}</p></section>` : ''
    };
    preview.innerHTML = `<article class="portfolio-paper portfolio-${esc(d.layout)} portfolio-${esc(d.font)}" style="--portfolio-ink:${esc(d.color)};--portfolio-bg:${esc(d.background)};${d.photos[0] ? `--portfolio-cover:url('${esc(d.photos[0])}')` : ''}"><header>${esc(d.title)}</header><section class="portfolio-hero" style="text-align:${esc(d.hero_align)}"><p>${esc(d.eyebrow)}</p><h2 style="font-size:calc(clamp(28px,4vw,58px) * ${Number(d.hero_size)/100})">${esc(d.tagline)}</h2></section>${d.section_order.map(s => sections[s]).join('')}</article>`;
    view.querySelector('[data-photo-list]').innerHTML = d.photos.map((p,i)=>{const a=d.photo_adjust[i]; return `<details class="portfolio-photo-control"><summary>Photo ${i+1}</summary><img src="${esc(p)}" alt="Photo ${i+1} thumbnail" style="width:80px;height:60px;object-fit:cover"><label class="field"><span>Crop left / right</span><input type="range" min="0" max="100" data-photo-index="${i}" data-photo-field="x" value="${a.x}"></label><label class="field"><span>Crop up / down</span><input type="range" min="0" max="100" data-photo-index="${i}" data-photo-field="y" value="${a.y}"></label><label class="field"><span>Zoom</span><input type="range" min="100" max="200" data-photo-index="${i}" data-photo-field="zoom" value="${a.zoom}"></label><button type="button" class="link" data-move="${i}" data-direction="-1" ${i===0?'disabled':''}>Move earlier</button> <button type="button" class="link" data-move="${i}" data-direction="1" ${i===d.photos.length-1?'disabled':''}>Move later</button> <button type="button" class="link" data-remove="${i}">Remove</button></details>`;}).join('');
  };
  form.addEventListener('input', e => { if (e.target.dataset.photoField) { const a=d.photo_adjust[Number(e.target.dataset.photoIndex)]; a[e.target.dataset.photoField]=Number(e.target.value); changed(); const img=preview.querySelectorAll('.portfolio-images img')[Number(e.target.dataset.photoIndex)]; if(img){img.style.objectPosition=`${a.x}% ${a.y}%`;img.style.transform=`scale(${a.zoom/100})`;img.style.clipPath=`inset(${(a.zoom-100)/(2*a.zoom)*100}%)`;} } else if (e.target.name) { d[e.target.name] = e.target.name === 'section_order' ? e.target.value.split(',') : e.target.type === 'checkbox' ? e.target.checked : e.target.value; changed(); render(); } });
  form.addEventListener('click', e => { const b = e.target.closest('[data-remove]'); if (b) { const i=Number(b.dataset.remove); d.photos.splice(i,1); d.photo_adjust.splice(i,1); changed(); render(); return; } const move=e.target.closest('[data-move]'); if(move){const i=Number(move.dataset.move), j=i+Number(move.dataset.direction); if(j<0||j>=d.photos.length)return; [d.photos[i],d.photos[j]]=[d.photos[j],d.photos[i]]; [d.photo_adjust[i],d.photo_adjust[j]]=[d.photo_adjust[j],d.photo_adjust[i]]; changed(); render();} });
  form.querySelector('[data-photos]').onchange = async e => {
    try {
      error.textContent = '';
      for (const file of [...e.target.files].slice(0, 6-d.photos.length)) {
        const bitmap = await photoBitmap(file), scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas'); canvas.width = Math.max(1,Math.round(bitmap.width*scale)); canvas.height = Math.max(1,Math.round(bitmap.height*scale)); canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height); bitmap.close();
        const data = canvas.toDataURL('image/jpeg', 0.72);
        if (data.length > 650000) throw new Error('This photo is too detailed to save; try a smaller image.');
        d.photos.push(data); d.photo_adjust.push({x:50,y:50,zoom:100}); changed(); render();
      }
    } catch (ex) { error.textContent = ex.message; } finally { e.target.value = ''; }
  };
  view.querySelector('[data-refresh]').onclick = render;
  view.querySelector('[data-save]').onclick = async () => {
    if (saving) return; saving = true; error.textContent = ''; const snapshot = JSON.stringify(d);
    try { await api('/portfolio', { method: 'PUT', body: d }); if (snapshot === JSON.stringify(d)) { dirty = false; markSaved(form); state.textContent = 'Saved'; } }
    catch (ex) { error.textContent = ex.message; } finally { saving = false; }
  };
  render();
}
