import { detectMedia, PHOTO_LIMIT, IMPORT_LIMIT } from '../src/app/import-types.js';
export function galleryDownloads(html, base, sourceURL) {
  const entries=[],seen=new Set();
  for(const match of html.matchAll(/<a\b([^>]{0,8000})>/gi)){
    const attrs=match[1], href=attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]?.replace(/&amp;/gi,'&');
    if(!href)continue;
    let u; try { u=new URL(href,base); } catch { continue; }
    // Only public download anchors, never page thumbnails or scripts.
    if(!/\.(zip|jpe?g|png|webp|gif|bmp|avif|hei[cf]|tiff?|mp4|webm|mov)$/i.test(u.pathname) && !/\bdownload(?:\s|=|$)/i.test(attrs))continue;
    try { sourceURL(u.href); } catch { continue; }
    if(!seen.has(u.href)){ seen.add(u.href);entries.push({url:u.href}); }
    if(entries.length>IMPORT_LIMIT)throw new Error('Gallery has more than 1,000 downloads. Import a smaller export.');
  }
  return entries;
}
export function sourceFilename(disposition, url, ext) {
  let name;
  try { name=decodeURIComponent(disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1] || disposition?.match(/filename="([^"]+)"/i)?.[1] || new URL(url).pathname.split('/').pop() || ''); } catch { name=''; }
  name=name.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g,'').slice(0,240);
  return name && /\.[a-z0-9]{2,5}$/i.test(name) ? name : `import.${ext}`;
}
export async function fetchImportSource(body, {sourceURL,need,json}, request = fetch) {
  let url;try { url=sourceURL(body.url); } catch(e){need(false,400,e.message);}
  let response;const signal=AbortSignal.timeout(60000);
  for(let hop=0;hop<5;hop++){
    response=await request(url,{redirect:'manual',signal,headers:{Accept:'*/*'}});
    if(![301,302,303,307,308].includes(response.status))break;
    await response.body?.cancel();
    need(hop<4,400,'Too many provider redirects. Use a direct download or ZIP export.');
    try { url=sourceURL(new URL(response.headers.get('location'),url).href); } catch { need(false,400,'The provider redirects to an unsupported host. Download its export and upload it here instead.'); }
  }
  need(response.ok && response.body,400,'Download unavailable. Make the file public or download an export and upload it here.');
  const html=/text\/html/i.test(response.headers.get('content-type') || '');
  const max=html?2*1024**2:PHOTO_LIMIT;
  if(Number(response.headers.get('content-length') || 0)>max){await response.body.cancel();need(false,413,'Link exceeds the download limit (35 MB; gallery pages 2 MB). Upload larger ZIPs directly.');}
  const reader=response.body.getReader(),chunks=[];let size=0;
  for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>max){await reader.cancel();need(false,413,'Link exceeds the safe download limit. Download the export and upload it directly.');}chunks.push(r.value);}
  const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
  const media=detectMedia(bytes);
  if(!media){
    const content=new TextDecoder().decode(bytes);
    let entries=[];try { entries=galleryDownloads(content,url,sourceURL); } catch(e){need(false,400,e.message);}
    need(entries.length,400,'No public downloads found. Private or JavaScript-only galleries and cloud folders need a downloaded ZIP/folder export. Passwords and access controls are never bypassed.');
    return json({entries});
  }
  return new Response(bytes,{headers:{'content-type':media.mime,'x-import-filename':encodeURIComponent(sourceFilename(response.headers.get('content-disposition'),url,media.ext)),'cache-control':'no-store','x-content-type-options':'nosniff'}});
}
