import { importPath, IMPORT_LIMIT, PHOTO_LIMIT, ZIP_LIMIT } from './import-types.js';
const crcTable = Array.from({length:256}, (_,n) => { for(let i=0;i<8;i++) n=n&1?0xedb88320^(n>>>1):n>>>1; return n>>>0; });
export const crc32 = bytes => { let n=0xffffffff; for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8); return (n^0xffffffff)>>>0; };
// Read directory sizes before allocating decompressed bytes; never trust ZIP entry names.
export async function extractZip(file, progress = () => {}) {
  if(file.size>ZIP_LIMIT)throw new Error('ZIP files must be 100 MB or smaller. Split larger exports into folders.');
  const bytes=new Uint8Array(await file.arrayBuffer()), v=new DataView(bytes.buffer);
  let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(v.getUint32(i,true)===0x06054b50 && i+22+v.getUint16(i+20,true)===bytes.length){end=i;break;}
  if(end<0)throw new Error('Invalid or truncated ZIP.');
  const count=v.getUint16(end+10,true), size=v.getUint32(end+12,true), start=v.getUint32(end+16,true);
  if(v.getUint16(end+4,true)||v.getUint16(end+6,true)||v.getUint16(end+8,true)!==count||count===65535||start+size!==end)throw new Error('Split archives and ZIP64 are not supported. Export a smaller ZIP.');
  if(count>IMPORT_LIMIT)throw new Error('A ZIP can contain up to 1,000 entries.');
  const entries=[], seen=new Set();let at=start,total=0;
  for(let i=0;i<count;i++){
    if(at+46>end || v.getUint32(at,true)!==0x02014b50)throw new Error('Invalid ZIP directory.');
    const flags=v.getUint16(at+8,true),method=v.getUint16(at+10,true),crc=v.getUint32(at+16,true),compressed=v.getUint32(at+20,true),expanded=v.getUint32(at+24,true),nl=v.getUint16(at+28,true),el=v.getUint16(at+30,true),cl=v.getUint16(at+32,true),local=v.getUint32(at+42,true);
    if(at+46+nl+el+cl>end)throw new Error('Invalid ZIP entry.');
    const path=new TextDecoder('utf-8',{fatal:true}).decode(bytes.slice(at+46,at+46+nl));
    at+=46+nl+el+cl;
    importPath(path.endsWith('/')?path.slice(0,-1):path);
    if(flags&1)throw new Error('Password-protected ZIPs cannot be imported. Extract them first.');
    if(![0,8].includes(method))throw new Error('Unsupported ZIP compression. Use a standard ZIP or extract it first.');
    if(((v.getUint32(at-(46+nl+el+cl)+38,true)>>>16)&0xf000)===0xa000)throw new Error('ZIP symbolic links are not allowed.');
    if(path.endsWith('/') || path.startsWith('__MACOSX/') || path.split('/').pop()==='.DS_Store')continue;
    if(seen.has(path))throw new Error('ZIP contains duplicate paths.');seen.add(path);
    total+=expanded;
    if(expanded>PHOTO_LIMIT || total>250*1024**2)throw new Error('ZIP expands beyond the safe limit (35 MB per file, 250 MB total).');
    if(local+30>start || v.getUint32(local,true)!==0x04034b50 || v.getUint16(local+8,true)!==method || v.getUint16(local+6,true)!==flags)throw new Error('Invalid ZIP file header.');
    const begin=local+30+v.getUint16(local+26,true)+v.getUint16(local+28,true);
    if(begin+compressed>start)throw new Error('Truncated ZIP file.');
    const localName=new TextDecoder('utf-8',{fatal:true}).decode(bytes.slice(local+30,local+30+v.getUint16(local+26,true)));
    if(localName!==path)throw new Error('ZIP paths do not match.');
    entries.push({path,begin,compressed,expanded,method,crc});
  }
  if(at!==end)throw new Error('Invalid ZIP directory length.');
  const result=[];
  for(const e of entries){
    let data=bytes.slice(e.begin,e.begin+e.compressed);
    if(e.method===8){
      const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),parts=[];let length=0;
      try { for(;;){const r=await reader.read();if(r.done)break;length+=r.value.length;if(length>e.expanded)throw new Error('ZIP expanded size does not match its directory.');parts.push(r.value);} }
      catch(error){await reader.cancel().catch(()=>{});throw error;}
      data=new Uint8Array(length);let off=0;for(const p of parts){data.set(p,off);off+=p.length;}
    }
    if(data.length!==e.expanded || crc32(data)!==e.crc)throw new Error('ZIP integrity check failed. Download the export again.');
    result.push({file:new File([data],e.path.split('/').pop()),path:e.path});progress(result.length,entries.length);
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  return result;
}
