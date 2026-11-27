// Reference-led layouts are ordinary editable layers, never flattened page images.
export const REFERENCE_TEMPLATES = {
  editorial:{label:'Charcoal editorial',note:'Reference 1 · serif + script, arches, layered photographs',paper:'#f5f5f1',ink:'#292c2a',title_font:'bodoni',heading_font:'bodoni',body_font:'montserrat'},
  columns:{label:'Monochrome packages',note:'Reference 2 · photo triptych, narrow rails, package columns',paper:'#f3f3ee',ink:'#232624',title_font:'bodoni',heading_font:'bodoni',body_font:'montserrat'},
  minimal:{label:'Minimal ivory',note:'Reference 3 · quiet typography and a three-photo side strip',paper:'#faf9f5',ink:'#333631',title_font:'cormorant',heading_font:'cormorant',body_font:'montserrat'}
};
const samples=['/demo/wedding-walk.jpg','/demo/wedding-kiss.jpg','/demo/wedding-bride-forest.jpg','/demo/wedding-henna.jpg','/demo/wedding-path.jpg','/demo/wedding-bride-tree.jpg','/demo/wedding-reception.jpg','/demo/wedding-guests.jpg'];
const fields=['studio','client','contact','date','venue','title','intro','about','footer','terms','pricing_note','total_label','discount_label','email','phone','number','valid_until','signature'];
const structuredBinding = b => b?.match(/^(heading|event|delivery|custom)(?:-(name|date|venue|guests|photo|video|drone|assistants|title|description|body))?:([a-z0-9-]+)$/);
function boundField(d,b){
  const m=structuredBinding(b);if(!m)return null;
  if(m[1]==='heading')return [d.headings,m[3]];
  const list={event:d.events,delivery:d.deliverables,custom:d.custom_sections}[m[1]];
  return list?.[Number(m[3])]?[list[Number(m[3])],m[2]]:null;
}
export function readLayerText(l,d){
  const b=l.binding;if(!b)return l.text||'';
  if(fields.includes(b))return d[b]||'';
  const field=boundField(d,b);if(field)return String(field[0]?.[field[1]]??l.text??'');
  if(b==='discount-value')return '−'+money(d,Math.min(d.items.reduce((s,x)=>s+x.qty*x.rate,0),d.discount||0));
  if(b==='tax-value')return money(d,Math.max(0,d.items.reduce((s,x)=>s+x.qty*x.rate,0)-(d.discount||0))*(d.tax||0)/100);
  const m=b.match(/^item-(name|description|price|qty):(\d+)$/);
  if(m){const item=d.items?.[+m[2]];if(!item)return '';if(m[1]==='price')return money(d,item.qty*item.rate);return String(item[m[1]]??'');}
  if(b==='total'){const sub=d.items.reduce((s,x)=>s+Math.round(x.qty*x.rate*100),0),discount=Math.min(sub,Math.round(d.discount*100));return money(d,((sub-discount)+Math.round((sub-discount)*d.tax/100))/100);}
  return l.text||'';
}
export function writeLayerText(l,d,value){
  const b=l.binding;if(fields.includes(b)){d[b]=value;return;}
  const field=boundField(d,b);if(field){field[0][field[1]]=typeof field[0][field[1]]==='number'?Math.max(0,Number(value)||0):value;return;}
  const m=b?.match(/^item-(name|description):(\d+)$/);if(m&&d.items[+m[2]]){d.items[+m[2]][m[1]]=value;return;}
  l.text=value;
}
const money=(d,v)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:d.currency||'INR',maximumFractionDigits:2}).format(v);
export function applyReferenceTemplate(d,kind){
  const theme=REFERENCE_TEMPLATES[kind];if(!theme)return;
  Object.assign(d,theme,{template:'white',canvas_template:kind,reference_version:1,preset:'white',color:'#2b2d2c',text_color:'#ffffff'});
  delete d.label;delete d.note;
  for(const item of d.items)if(!item.description)item.description='Thoughtful coverage of your celebration.\nEdited, high-resolution photographs.\nA private online gallery to share.';
  d.layers=[];d.sections=[];d.custom_sections=[];d.page_bg={};d.reference_item_count=0;
  const bg=(key,color)=>{d.page_bg[key]=color;};
  const page=(key,title,color=theme.paper)=>{if(key!=='cover'){d.sections.push(key);d.custom_sections.push({id:key,kind:'blank',title,body:''});}bg(key,color);return key;};
  let z=0;
  const put=(p,type,x,y,w,h,values={})=>{const l={id:'r-'+(++z),page:p,type,x,y,w,h,z,opacity:100,rotate:0,...values};d.layers.push(l);return l;};
  const txt=(p,text,x,y,w,size=3,extra={})=>put(p,'text',x,y,w,10,{text,font:theme.body_font,font_role:'body',size,color:theme.ink,bg:'',align:'left',line:1.35,spacing:0,...extra});
  const title=(p,text,x,y,w,size=7,extra={})=>txt(p,text,x,y,w,size,{font:theme.heading_font,font_role:'heading',line:1.05,...extra});
  const script=(p,text,x,y,w,size=6,extra={})=>txt(p,text,x,y,w,size,{font:'hand',line:1.1,...extra});
  const photo=(p,index,x,y,w,h,extra={})=>put(p,'photo',x,y,w,h,{src:d.photos?.[index]||samples[index%samples.length],fit:'cover',fx:50,fy:50,zoom:100,radius:0,shape:'rect',mono:false,...extra});
  const shape=(p,x,y,w,h,fill,extra={})=>put(p,'shape',x,y,w,h,{bg:fill,stroke:'',stroke_width:0,radius:0,shape:'rect',...extra});
  const line=(p,x,y,w,color='#b9b9b1')=>shape(p,x,y,w,.15,color);
  const label=(p,text,x,y,w=80,size=1.8,extra={})=>txt(p,text,x,y,w,size,{spacing:.1,...extra});
  page('cover','Cover');
  if(kind==='editorial'){
    photo('cover',0,0,0,100,141.4);
    shape('cover',0,0,100,45,'#18221d',{opacity:16});
    label('cover',d.studio,10,15,80,1.7,{binding:'studio',align:'center',color:'#ffffff'});
    title('cover','WEDDING',7,20,86,12,{binding:'title',font_role:'title',align:'center',color:'#ffffff',spacing:-.055});
    script('cover','pricing guide',40,34,53,7,{color:'#ffffff'});
    label('cover',d.client,10,128,80,2.1,{binding:'client',color:'#ffffff',align:'center'});
    const contents=page('custom-contents','Contents','#2b2d2c');
    photo(contents,1,77,9,25,35,{frame:'polaroid',rotate:-3});
    title(contents,'CONTENT',11,34,70,9,{color:'#f6f5ef',spacing:-.04});
    script(contents,'in this guide',35,45,55,6,{color:'#f6f5ef'});
    [['About','4'],['The experience','3'],['Packages & add-ons','3'],['Your quotation','7'],['Frequently asked questions','6']].forEach(([s,n],i)=>{const y=60+i*8.5;line(contents,11,y,64,'#777b75');txt(contents,s,12,y+2,54,3,{font:'cormorant',italic:true,color:'#f6f5ef'});txt(contents,n,69,y+2,5,2.6,{font:'cormorant',italic:true,color:'#f6f5ef',align:'right'});});
    script(contents,'with love',35,116,40,5,{align:'center',color:'#c1c6bb'});
    const packages=page('custom-packages','Pricing packages');
    title(packages,'PRICING',10,10,80,9,{spacing:-.04});script(packages,'packages',31,20,55,7);
    for(let i=0;i<Math.min(3,d.items.length);i++){
      const y=34+i*33,reverse=i%2===1;
      photo(packages,i+1,reverse?63:10,y,27,28,{shape:reverse?'arch':'rect'});
      if(!reverse)photo(packages,i+3,29,y+15,12,17,{rotate:12,frame:'thin'});
      const x=reverse?10:44,w=reverse?48:47;
      title(packages,d.items[i].name,x,y,w,4,{binding:`item-name:${i}`});
      txt(packages,'Honest moments, thoughtfully captured.',x,y+6,w,2.7,{font:'cormorant',italic:true});
      txt(packages,d.items[i].description||'Thoughtful coverage of your celebration.\nEdited, high-resolution photographs.\nA private online gallery to share.',x,y+12,w,2.2,{binding:d.items[i].description?`item-description:${i}`:undefined});
      txt(packages,'',x,y+26,w,3,{binding:`item-price:${i}`,font:'cormorant'});
    }
    const about=page('custom-about','About your studio');
    photo(about,2,29,23,42,58,{shape:'arch'});
    script(about,'Hi, we are your storytellers',15,11,73,7,{rotate:-7,align:'center'});
    ['10','24','100'].forEach((s,i)=>{title(about,s,10+i*27,89,26,9,{font:'cormorant',italic:true,align:'center'});txt(about,['years of\nexperience','stories\ncaptured','happy\nmemories'][i],12+i*27,101,22,2.4,{align:'center'});if(i<2)shape(about,37+i*27,87,.15,21,'#b9b9b1');});
    txt(about,'',16,117,68,2.5,{binding:'about',align:'center'});
    const testimonial=page('custom-story','A client story','#2b2d2c');
    script(testimonial,'A story worth remembering',10,22,80,7,{color:'#f5f5f1',align:'center',rotate:-6});
    photo(testimonial,1,34,45,32,41,{shape:'arch'});
    txt(testimonial,'Add a client’s own words here. A favourite memory, a little gratitude, a story you loved being part of.\n\nReplace this sample text with an approved testimonial before sharing.',19,95,62,2.6,{color:'#f5f5f1',align:'center',italic:true});
    const faq=page('custom-faq','Frequently asked questions');
    photo(faq,1,0,0,100,39);
    shape(faq,0,31,100,111,theme.paper,{shape:'torn'});
    title(faq,'FAQ’S',9,46,40,9);script(faq,'about working with us',34,49,62,5);
    photo(faq,4,10,65,18,30);photo(faq,2,10,101,18,30,{mono:true});
    const questions=[['Can we customise a package?','Absolutely. Tell us what matters most and we’ll tailor the coverage.'],['Do you offer engagement sessions?','Yes. Ask us about a relaxed session before your wedding day.'],['How long until we receive our photos?','Your agreed delivery timeline will be included in your quotation.'],['Can we request particular photographs?','Share your ideas and important moments with us ahead of the day.'],['How do you organise family photographs?','A short group list helps us keep portraits thoughtful and relaxed.'],['Can we add extra coverage?','Subject to availability. Confirm additional hours and pricing with us.']];
    questions.forEach(([q,a],i)=>{const x=i%2?65:34,y=65+Math.floor(i/2)*25;txt(faq,q,x,y,26,2.8,{font:'cormorant',italic:true});txt(faq,a,x,y+8,26,2.05);});
  } else if(kind==='columns') {
    for(let i=0;i<3;i++)photo('cover',i,i*33.34,0,33.34,31,{mono:true});
    const n=3,height=105/n;
    for(let group=0;group<n;group++){
      const y=31+group*height;
      photo('cover',group+3,0,y,22,height,{mono:true});shape('cover',22,y,.14,height,'#9d9f96');line('cover',22,y,78,'#9d9f96');
      title('cover',['WEDDING\nPHOTOGRAPHY','ELOPEMENT','ENGAGEMENT'][group],27,y+3,68,4,{align:'center'});
      for(let col=0;col<2;col++){
        const i=group*2+col,x=31+col*34,w=29,item=d.items[i];
        if(item){title('cover',item.name,x,y+14,w,2.8,{binding:`item-name:${i}`,align:'center'});txt('cover',item.description||'Thoughtful coverage\nEdited photographs\nPrivate online gallery\nYour story, preserved',x,y+20,w,1.3,{binding:item.description?`item-description:${i}`:undefined});label('cover','STARTING AT',x,y+height-7,w,1.5);txt('cover','',x,y+height-4,w,2.5,{binding:`item-price:${i}`,font:'cormorant'});}
        else {title('cover','BESPOKE',x,y+14,w,2.8,{align:'center'});txt('cover','A package shaped around you.\nTell us about your plans.\nWe’ll tailor the details together.',x,y+20,w,1.3);label('cover','LET’S TALK',x,y+height-6,w,1.8);}
      }
    }
    label('cover','',23,138,74,1.4,{binding:'studio',align:'center'});
  } else {
    photo('cover',0,0,0,100,102.5);
    title('cover','PRICING GUIDE',10,111,80,6.4,{font_role:'title',align:'center',spacing:.16});
    label('cover','',10,121,80,1.8,{binding:'studio',align:'center'});
    label('cover','',8,134,84,1.15,{binding:'contact',align:'center',spacing:.02});
    const pricing=page('custom-ivory-pricing','Photography pricing guide');
    for(let i=0;i<3;i++)photo(pricing,i+2,64,i*47.14,33,44.5);
    title(pricing,'PHOTOGRAPHY\nPRICING GUIDE',10,17,50,4,{spacing:.14});
    label(pricing,'',10,29,48,1.4,{binding:'studio',spacing:.1});
    for(let i=0;i<Math.min(d.items.length,3);i++){
      const y=43+i*29;
      title(pricing,d.items[i].name,10,y,48,3.2,{binding:`item-name:${i}`,spacing:.08});
      txt(pricing,'',10,y+6,48,2.5,{binding:`item-price:${i}`,font:'cormorant'});
      txt(pricing,d.items[i].description||'Wedding day coverage\nLocation planning\nOnline gallery for viewing & sharing\nHigh-resolution edited images',10,y+12,47,1.9,{binding:d.items[i].description?`item-description:${i}`:undefined,spacing:.025});
    }
  }
  // Actual quote totals live on their own editable pages, not invented package prices.
  syncReferencePricing(d);
  const terms=page('custom-booking','Booking & next steps');
  title(terms,'THE NEXT CHAPTER',10,16,80,6,{align:'center',spacing:.08});
  txt(terms,'',12,34,76,2.5,{binding:'terms',line:1.7});
  txt(terms,'',12,118,76,3.5,{binding:'footer',font:'cormorant',italic:true,align:'center'});
  label(terms,'',10,131,80,1.8,{binding:'contact',align:'center'});
}
export function syncReferencePricing(d){
  if(!d.canvas_template||d.canvas_template.startsWith('pdf-'))return false;let added=false;
  const next=(type,page,x,y,w,h,values)=>{d.layers.push({id:'s-'+crypto.randomUUID().slice(0,32),type,page,x,y,w,h,z:Math.min(980,d.layers.length+10),rotate:0,opacity:100,...values});};
  const theme=REFERENCE_TEMPLATES[d.canvas_template];
  for(let i=Math.min(d.items.length,Number(d.reference_item_count)||0);i<d.items.length;i++){
    const key='custom-quote-'+Math.floor(i/8),row=i%8,y=37+row*8;
    if(!d.custom_sections.some(p=>p.id===key)){
      d.custom_sections.push({id:key,kind:'blank',title:'Your quotation'+(i>=8?' · continued':''),body:''});d.sections.push(key);d.page_bg[key]=theme.paper;added=true;
      next('text',key,10,13,80,10,{text:'YOUR QUOTATION',font:theme.heading_font,font_role:'heading',size:5.8,color:theme.ink,line:1.1,spacing:.08,align:'left'});
      next('text',key,10,24,80,10,{text:'',binding:'client',font:theme.body_font,font_role:'body',size:2.6,color:theme.ink,line:1.4});
      next('text',key,10,111,50,10,{text:d.total_label||'Total',binding:'total_label',font:theme.heading_font,font_role:'heading',size:4,color:theme.ink});
      next('text',key,55,111,35,10,{text:'',binding:'total',font:theme.heading_font,font_role:'heading',size:4,color:theme.ink,align:'right'});
      next('text',key,10,125,80,10,{text:d.pricing_note||'',binding:'pricing_note',font:theme.body_font,font_role:'body',size:2,color:theme.ink,line:1.5});
    }
    if(d.layers.some(l=>l.page===key&&l.binding===`item-name:${i}`))continue;
    next('text',key,10,y,60,8,{text:'',binding:`item-name:${i}`,font:theme.body_font,font_role:'body',size:2.9,color:theme.ink,line:1.3});
    next('text',key,72,y,18,8,{text:'',binding:`item-price:${i}`,font:theme.heading_font,font_role:'heading',size:2.9,color:theme.ink,align:'right'});
    added=true;
  }
  d.reference_item_count=d.items.length;
  return added;
}
