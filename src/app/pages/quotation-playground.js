import { quotationsView } from './quotations.js';
import { quotationDefaults, applyPDFTemplate } from '../quote-controls.js';
import { REFERENCE_TEMPLATES, applyReferenceTemplate } from '../quote-templates.js';

// A public, synthetic playground: no login impersonation and no access to customer data.
// The actual studio editor uses the same controls with authenticated API persistence.
export async function quotationPlayground(root) {
  document.body.className = 'glass q-demo';
  document.title = 'piksnic · Quotation builder preview';
  const initial = quotationDefaults({name:'The Story Studio',email:'hello@yourstudio.com'});
  Object.assign(initial,{client:'Ananya & Rohan',event:'Wedding celebrations',date:'2027-02-20',venue:'Pune',number:'QT-PREVIEW',title:'Your story,\nbeautifully told.',sections:['events','deliverables','pricing','terms','closing'],photos:[],items:[{name:'Wedding photography',description:'Two days of thoughtful coverage.\nTwo photographers.\nHigh-resolution edited photographs.\nPrivate online gallery.',qty:1,rate:150000},{name:'Cinematography',description:'Two cinematographers.\nA wedding teaser and film.\nYour story, thoughtfully edited.',qty:1,rate:60000},{name:'Fine-art albums',description:'Premium paper and beautifully printed keepsakes.',qty:2,rate:15000}],events:[{name:'Sangeet & Mehendi',date:'2027-02-20',venue:'Pune',photo:2,video:2,drone:0,assistants:1,guests:150},{name:'Wedding ceremony',date:'2027-02-21',venue:'Pune',photo:2,video:2,drone:1,assistants:1,guests:300}]});
  applyPDFTemplate(initial,'white');
  let quotationData = initial;
  try { const saved=JSON.parse(localStorage.getItem('piksnic-quotation-playground'));if(saved?.template && saved?.items && Array.isArray(saved.layers)) quotationData=saved; } catch {}
  const reference=new URLSearchParams(location.search).get('reference');
  if(REFERENCE_TEMPLATES[reference] && quotationData.canvas_template!==reference){quotationData.title='WEDDING';if(quotationData===initial)quotationData.photos=[];applyReferenceTemplate(quotationData,reference);}
  root.innerHTML='<div class="q-demo-banner"><b>Quotation playground</b><span>Try every control. Demo changes stay in this browser—not in your live studio.</span><button type="button" class="btn ghost sm" data-reset-playground>Reset demo</button></div><main class="dash-main" data-quotation-playground></main>';
  root.querySelector('[data-reset-playground]').onclick=()=>{if(confirm('Reset this demo to its starting template?')){localStorage.removeItem('piksnic-quotation-playground');quotationPlayground(root);}};
  await quotationsView(root.querySelector('[data-quotation-playground]'),'new',quotationData,{demo:true});
}
