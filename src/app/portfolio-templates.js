import { esc } from './ui.js';
import './portfolio-designs.css';

// Sample photos are local demo assets, never added to a photographer's saved portfolio.
const photos = ['wedding-bride-tree','wedding-kiss','wedding-walk','wedding-henna','wedding-path','wedding-reception'].map(n => `/demo/${n}.jpg`);
export const portfolioTemplates = [
  ['truth','Honest editorial','Bold type and monochrome moments'],
  ['adventure','Adventure stories','A modern, expressive journal'],
  ['filmstrip','Filmstrip','A cinematic sequence of photographs'],
  ['north','Cinematic weddings','A striking full-frame introduction'],
  ['portrait','Quiet portrait','Minimal and quietly confident'],
  ['stories','Featured stories','An editorial collection of projects'],
  ['floral','Floral mosaic','A rich, detailed image mosaic'],
  ['wedding','Wedding gallery','An immersive featured celebration'],
  ['evora','Classic weddings','Timeless imagery and layered stories'],
  ['masonry','Portrait masonry','A varied, image-led portrait grid'],
];
export function templatePreview(id, name) {
  const headlines = { truth:'HELLO THERE', adventure:'CAPTURING REAL MOMENTS', filmstrip:'Your story', north:'THE PORTFOLIO', portrait:'Timeless photographs', stories:'FEATURED STORIES', floral:'Stories in bloom', wedding:'THE WEDDING GALLERY', evora:'EVERLASTING MOMENTS', masonry:'PORTRAITS' };
  return `<article class="portfolio-paper portfolio-template-sample portfolio-${esc(id)} portfolio-classic" style="--portfolio-ink:#403b36;--portfolio-bg:#f7f4ef;--portfolio-cover:url('${photos[0]}')"><header>THE STUDIO <span>WORK &nbsp; ABOUT &nbsp; CONTACT</span></header><section class="portfolio-hero"><p>PHOTOGRAPHY &amp; STORIES</p><h2>${esc(headlines[id] || name)}</h2><p>Honest moments, beautifully remembered.</p></section><section class="portfolio-gallery"><h2>Selected stories</h2><div class="portfolio-images">${photos.map((p,i)=>`<img src="${p}" alt="Sample wedding photograph ${i+1}" loading="lazy">`).join('')}</div></section><section class="portfolio-about"><h2>Made of moments</h2><p>Thoughtful photographs for stories worth remembering.</p></section></article>`;
}
export function templateGallery() {
  return `<section class="portfolio-template-picker" aria-labelledby="portfolio-templates-title"><div><p class="eyebrow">YOUR STARTING POINT</p><h2 id="portfolio-templates-title" class="display">Choose your portfolio design</h2><p class="muted">Preview a design, then make it yours. Choosing a design keeps your existing words and photos.</p></div><div class="portfolio-template-grid">${portfolioTemplates.map(([id,name,description])=>`<article class="portfolio-template-card"><div class="portfolio-template-thumb" aria-label="${esc(name)} sample preview">${templatePreview(id,name)}</div><div class="portfolio-template-caption"><div><h3>${esc(name)}</h3><p class="small muted">${esc(description)}</p></div><div class="btns"><button type="button" class="btn ghost sm" data-template-preview="${id}">Preview</button><button type="button" class="btn dark sm" data-template-choose="${id}">Choose</button></div></div></article>`).join('')}</div><dialog class="portfolio-template-dialog"><div class="portfolio-template-dialog-head"><div><span class="eyebrow">TEMPLATE PREVIEW</span><h2 data-template-name></h2></div><button type="button" class="btn ghost" data-template-close>Close</button></div><div class="portfolio-template-dialog-body" data-template-body></div><div class="portfolio-template-dialog-foot"><p class="small muted">Sample photos are for preview only. Your own content stays yours.</p><button type="button" class="btn dark" data-template-apply>Choose this design</button></div></dialog></section>`;
}
