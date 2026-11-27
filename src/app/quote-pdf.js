// The original PDF-style designs, built from the same editable layers as the references.
// Reconcile new rows only: never reset an edited or deliberately deleted element.
export const isPDFCanvas = d => /^pdf-(white|burgundy)$/.test(d.canvas_template || '');
export function enablePDFEditing(d) {
  d.canvas_template='pdf-'+d.template;
  d.photos=(d.photos||[]).map(src=>src==='/demo/wedding-joke.jpg'?'/demo/wedding-walk.jpg':src);
  d.pdf_generated ||= [];
  d.layers ||= [];d.custom_sections ||= [];d.page_bg ||= {};
  syncPDFLayout(d);
  return d;
}
export function syncPDFLayout(d) {
  if(!isPDFCanvas(d))return false;
  const dark=d.template==='burgundy',paper=d.paper||'#ffffff',accent=d.color||'#400b09',ink=d.ink||'#292623',light=d.text_color||'#ffffff';
  const seen=new Set(d.pdf_generated||[]);let added=false;
  const put=(id,page,type,x,y,w,h,extra={})=>{
    id='p-'+id;
    if(seen.has(id)||d.layers.length>=400)return;
    seen.add(id);d.layers.push({id,page,type,x,y,w,h,z:d.layers.length+1,rotate:0,opacity:100,...extra});added=true;
  };
  const text=(id,page,binding,x,y,w,size=2.3,extra={})=>put(id,page,'text',x,y,w,10,{text:'',binding,font:d.body_font||'arial',font_role:'body',size,color:dark&&page!=='cover'?light:ink,line:1.5,align:'left',...extra});
  const words=(id,page,value,x,y,w,size=2.3,extra={})=>text(id,page,undefined,x,y,w,size,{text:value,...extra});
  const heading=(id,page,binding,fallback,y=14)=>text(id,page,binding,8,y,84,2.7,{text:fallback,font:d.heading_font||'arial',font_role:'heading',align:'center',upper:true,spacing:.12});
  const shape=(id,page,x,y,w,h,bg,extra={})=>put(id,page,'shape',x,y,w,h,{bg,stroke:'',stroke_width:0,shape:'rect',radius:0,...extra});
  const photo=(id,page,slot,x,y,w,h,extra={})=>put(id,page,'photo',x,y,w,h,{src:slot===8?(d.logo||'/demo/wedding-walk.jpg'):(d.photos?.[slot]||'/demo/wedding-walk.jpg'),photo_slot:slot,fit:'cover',fx:d.photo_adjust?.[slot]?.x??50,fy:d.photo_adjust?.[slot]?.y??d.image_y??50,zoom:100,radius:0,...extra});
  const mark=(id,page,y,color=ink)=>{text(id+'-studio',page,'studio',10,y,80,3.5,{font_role:'title',align:'center',color,logo_fallback:true});photo(id+'-logo',page,8,40,y-2,20,10,{fit:'contain'});};
  const overflow=(family,index,title)=>{
    if(index===0)return family;
    const key='custom-pdf-'+family+'-'+index,tag='page-'+key;
    if(!seen.has(tag)){
      if(d.custom_sections.length>=40)return family;
      d.custom_sections.push({id:key,kind:'blank',title,body:''});d.sections.push(key);seen.add(tag);
    }
    return key;
  };
  for(const key of ['cover','story','events','deliverables','pricing','terms','closing'])if(!seen.has('page-'+key)){
    if(!d.page_bg[key])d.page_bg[key]=dark&&!['cover','terms'].includes(key)?accent:paper;
    seen.add('page-'+key);
  }
  // Inset photographic cover, serif headline and studio masthead.
  mark('cover','cover',7);
  if(!dark)text('cover-contact','cover','contact',54,8,39,1.5,{align:'right'});
  photo('cover-photo','cover',0,7,20,86,106);
  shape('cover-shade','cover',7,81,86,45,'#000000',{opacity:30});
  text('cover-title','cover','title',dark?13:13,dark?92:96,74,dark?5.4:6,{font_role:'title',italic:true,line:1.08,color:'#ffffff',align:dark?'center':'left'});
  text('cover-client','cover','client',13,116,74,2.4,{color:'#ffffff',align:dark?'center':'left',visibility:'client'});
  text('cover-date','cover','date',10,131,38,1.5,{align:'right'});text('cover-venue','cover','venue',52,131,38,1.5);
  photo('story-photo','story',1,8,10,84,53);
  heading('story-title','story','heading:story','Behind the lens',72);
  text('story-about','story','about',14,86,72,2.5,{align:'center',line:1.8});text('story-signature','story','signature',18,119,64,3,{font_role:'title',italic:true,align:'center'});
  // Event coverage is paginated, with each field still linked to the left controls.
  const eventPages=Math.max(1,Math.ceil((d.events||[]).length/3));
  for(let n=0;n<eventPages;n++){
    const page=overflow('events',n,'Event coverage · continued');
    if(!d.page_bg[page])d.page_bg[page]=dark?accent:paper;
    mark('events-'+n,page,10,dark?light:ink);heading('events-title-'+n,page,'heading:events','The celebration',24);
    text('events-intro-'+n,page,'intro',13,34,74,1.8,{align:'center'});
    if(!dark){
      ['Date / event','Venue','Guests','Photo','Film','Drone / support'].forEach((label,c)=>words('event-label-'+n+'-'+c,page,label,9+c*14,51,13,1.45,{align:'center'}));
      for(let r=0;r<4;r++)shape('event-line-'+n+'-'+r,page,8,49+r*14,84,.15,'#d3d1cd');
      photo('event-photo-'+n,page,2,8,106,84,27);
    }
    for(let j=0;j<3;j++){
      const i=n*3+j;if(!d.events?.[i])continue;
      if(dark){
        const y=51+j*26;
        text('event-date-'+i,page,`event-date:${i}`,10,y,80,2.8,{align:'center'});
        text('event-name-'+i,page,`event-name:${i}`,10,y+5,80,2.7,{align:'center',upper:true});
        text('event-venue-'+i,page,`event-venue:${i}`,10,y+11,80,1.8,{align:'center'});
        for(const [c,k]of ['guests','photo','video','drone','assistants'].entries())text('event-'+k+'-'+i,page,`event-${k}:${i}`,8+c*17,y+17,16,1.6,{align:'center'});
        shape('event-rule-'+i,page,10,y+24,80,.15,light,{opacity:40});
      }else{
        const y=66+j*14;
        for(const [c,k]of ['date','venue','guests','photo','video','drone'].entries())text('event-'+k+'-'+i,page,`event-${k}:${i}`,9+c*14,y,13,1.5,{align:'center'});
        text('event-name-'+i,page,`event-name:${i}`,9,y+4,13,1.5,{align:'center'});
        text('event-assistants-'+i,page,`event-assistants:${i}`,80,y+4,11,1.5,{align:'center'});
      }
    }
  }
  // Photograph-led deliverables: white grid or staggered cinematic triptych.
  const cols=dark?3:2,per=dark?3:4;
  for(let i=0;i<Math.max(1,(d.deliverables||[]).length);i++){
    const page=overflow('deliverables',Math.floor(i/per),'Deliverables · continued');
    if(!d.page_bg[page])d.page_bg[page]=dark?accent:paper;
    heading('delivery-heading-'+Math.floor(i/per),page,'heading:deliverables','Photographs & films');
    if(!d.deliverables?.[i])continue;
    const col=i%cols,row=Math.floor((i%per)/cols),x=8+col*(dark?29:44),w=dark?26:40,y=(dark?39+(col===1?15:0):29+row*53);
    photo('delivery-photo-'+i,page,2+i%4,x,y,w,dark?43:31,{delivery_index:i});
    text('delivery-title-'+i,page,`delivery-title:${i}`,x,y+(dark?47:34),w,dark?2.4:2.8,{align:'center',font_role:'heading'});
    text('delivery-description-'+i,page,`delivery-description:${i}`,x,y+(dark?55:41),w,1.9,{align:'center'});
  }
  const itemPages=Math.max(1,Math.ceil((d.items||[]).length/6));
  for(let n=0;n<itemPages;n++){
    const page=overflow('pricing',n,'Pricing · continued');if(!d.page_bg[page])d.page_bg[page]=dark?accent:paper;
    heading('pricing-heading-'+n,page,'heading:pricing','The complete experience',dark?23:14);
    for(let j=0;j<6;j++){
      const i=n*6+j;if(!d.items?.[i])continue;const y=37+j*10;
      shape('price-rule-'+i,page,8,y-2,84,.15,dark?light:'#c9c5bf');
      text('price-name-'+i,page,`item-name:${i}`,11,y,49,2.3,{upper:true});
      text('price-description-'+i,page,`item-description:${i}`,11,y+4,49,1.5);
      text('price-value-'+i,page,`item-price:${i}`,64,y,25,2.3,{align:'right'});
    }
    text('discount-label-'+n,page,'discount_label',11,101,50,2,{visibility:'discount'});
    text('discount-value-'+n,page,'discount-value',64,101,25,2,{align:'right',visibility:'discount'});
    words('tax-label-'+n,page,'Tax',11,106,50,2,{visibility:'tax'});text('tax-value-'+n,page,'tax-value',64,106,25,2,{align:'right',visibility:'tax'});
    shape('total-rule-'+n,page,8,112,84,.2,dark?light:ink);
    text('total-label-'+n,page,'total_label',11,115,49,2.8,{bold:true});text('total-value-'+n,page,'total',64,115,25,2.8,{bold:true,align:'right'});
    text('pricing-note-'+n,page,'pricing_note',10,123,80,1.7,{align:'center',italic:true});
    text('pricing-client-'+n,page,'client',10,130,80,1.6,{align:'center',visibility:'contact'});
    text('pricing-email-'+n,page,'email',10,134,80,1.3,{align:'center',visibility:'contact'});
  }
  photo('terms-photo','terms',6,0,0,100,141.4);
  shape('terms-panel','terms',8,46,84,85,paper,{opacity:95,radius:1});
  heading('terms-heading','terms','heading:terms','Terms & conditions',52);
  text('terms-text','terms','terms',13,64,74,1.85,{color:ink,line:1.7});
  photo('closing-photo','closing',7,0,0,100,141.4);
  shape('closing-shade','closing',0,83,100,58,'#000000',{opacity:40});
  text('closing-footer','closing','footer',10,112,80,2.4,{color:light,align:'center'});mark('closing','closing',126,light);
  for(const [i,p]of d.custom_sections.entries())if(p.kind!=='blank'){
    heading('custom-title-'+p.id.slice(-20),p.id,`custom-title:${i}`,p.title);
    text('custom-body-'+p.id.slice(-20),p.id,`custom-body:${i}`,10,30,80,2.4);
  }
  d.pdf_generated=[...seen];return added;
}
