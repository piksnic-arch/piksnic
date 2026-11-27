import { api, esc, toast } from '../ui.js';
import { holdUpdates, markSaved } from '../updates.js';
export async function importsView(view) {
  const {weddings} = await api('/overview');
  view.innerHTML = `<div class="pad import-workspace"><div class="head-row"><div><p class="eyebrow">Bring your work home</p><h1 class="display">Import <em>photos.</em></h1></div></div><p class="lead muted">Keep your original JPEG files, names and folder hierarchy. No resizing or recompression.</p>
    ${!weddings.length ? `<section class="card tool-empty"><h2 class="display">Start with a project.</h2><p class="muted">Create a project, then bring its photos here.</p><a href="/studio/weddings" data-link class="btn dark">Go to projects</a></section>` : `<section class="card"><label class="field"><span>Import into project</span><select data-project>${weddings.map(w=>`<option value="${w.id}">${esc(w.couple)}</option>`).join('')}</select></label><nav class="seg"><button class="on" data-mode="links">Cloud photo links</button><button data-mode="folder">Folder export</button></nav>
    <div data-links><h2 class="h2">Google Drive, Dropbox & photography sites</h2><p class="muted">Paste public links to individual original JPEG files, one per line. For folders, add the destination path before the link, separated by <b> | </b>.</p><label class="field"><span>Original photo links</span><textarea data-urls rows="7" placeholder="Wedding/Day 1/Ceremony/photo.jpg | https://www.dropbox.com/scl/fi/…/photo.jpg?dl=1\nhttps://drive.google.com/file/d/…/view"></textarea></label><p class="small muted">Photography sites: Pixieset, Pic-Time, ShootProof, SmugMug and Zenfolio public original-download URLs. Gallery page links are not original files.</p></div>
    <div data-folder hidden><h2 class="h2">Import an exported folder</h2><p class="muted">Download your originals from your current service, unzip if needed, then select the folder. Every subfolder is kept as a gallery section with its full path.</p><label class="field"><span>Choose a folder of original JPEGs</span><input type="file" webkitdirectory multiple data-files></label><p data-folder-count class="small muted"></p></div>
    <div class="import-note"><b>Good to know</b><p class="small">Private cloud accounts and automatic cloud-folder transfers are not connected yet. Use public file links, or a downloaded folder export. JPEG only; other file types are reported, never converted. Up to 35 MB per photo with cloud storage configured; 1.9 MB otherwise. Imports count towards your plan’s photo allowances. Face search is not indexed during import.</p></div>
    <div class="btns"><button class="btn dark" data-review>Review import</button><button class="btn ghost" data-start hidden>Start import</button><button class="btn ghost" data-stop hidden>Stop after this photo</button></div><p role="alert" class="form-error" data-error></p></section>
    <section class="card" data-results hidden><div class="head-row"><h2 class="h2">Import queue</h2><span data-progress class="muted small"></span></div><progress max="1" value="0" data-bar></progress><div data-queue></div><a class="btn ghost" data-open href="/studio/weddings/${weddings[0].id}/photos" data-link>Open project photos</a></section>`}</div>`;
  if (!weddings.length) return;
  let mode='links', files=[], queue=[], running=false, stop=false;
  const error=view.querySelector('[data-error]');
  view.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
    if (running) return; mode=b.dataset.mode;
    view.querySelectorAll('[data-mode]').forEach(x=>x.classList.toggle('on',x===b));
    view.querySelector('[data-links]').hidden=mode!=='links'; view.querySelector('[data-folder]').hidden=mode!=='folder';
    view.querySelector('[data-start]').hidden=true;
  });
  view.querySelector('[data-files]').onchange=e=>{files=[...e.target.files];view.querySelector('[data-folder-count]').textContent=`${files.length} files selected`;view.querySelector('[data-start]').hidden=true;};
  view.querySelector('[data-urls]').oninput=()=>{view.querySelector('[data-start]').hidden=true;};
  const render = () => {
    view.querySelector('[data-results]').hidden=false;
    view.querySelector('[data-queue]').innerHTML=queue.map(x=>`<div class="import-row"><span>${esc(x.path)}</span><small class="${x.status==='Failed'?'warn':'muted'}">${esc(x.message || x.status)}</small></div>`).join('');
    const done=queue.filter(x=>['Imported','Already imported','Failed','Skipped'].includes(x.status)).length;
    view.querySelector('[data-progress]').textContent=`${done} / ${queue.length} · ${queue.filter(x=>x.status==='Imported').length} imported · ${queue.filter(x=>x.status==='Failed').length} failed`;
    view.querySelector('[data-bar]').max=queue.length || 1;view.querySelector('[data-bar]').value=done;
  };
  view.querySelector('[data-review]').onclick=()=>{
    error.textContent='';
    try {
      if (mode==='folder') queue=files.map(file=>({file,path:file.webkitRelativePath || file.name,status:/\.jpe?g$/i.test(file.name)?'Ready':'Skipped',message:/\.jpe?g$/i.test(file.name)?'':'Skipped: not a JPEG'}));
      else queue=view.querySelector('[data-urls]').value.split('\n').map(s=>s.trim()).filter(Boolean).map((line,i)=>{
        const split=line.indexOf('|');const url=(split<0?line:line.slice(split+1)).trim();
        const u=new URL(url); if(u.protocol!=='https:') throw new Error('Photo links must start with https://');
        let path=split<0?decodeURIComponent(u.pathname.split('/').pop() || ''):line.slice(0,split).trim();
        if(split<0 && !/\.jpe?g$/i.test(path))path=`import-${i+1}.jpg`;
        return {url,path,status:'Ready'};
      });
      if (!queue.length) throw new Error('Choose a folder or paste photo links first.');
      if(queue.length>1000)throw new Error('Import up to 1,000 files at a time.');
      for(const x of queue)if(!x.path || x.path.length>500 || x.path.split('/').some(p=>!p || p==='.' || p==='..') || /[\\\x00-\x1f]/.test(x.path))throw new Error('Use folder paths under 500 characters, without empty parts, backslashes or “..”.');
      render();view.querySelector('[data-start]').hidden=!queue.some(x=>x.status==='Ready');
    }catch(e){error.textContent=e.message;}
  };
  view.querySelector('[data-stop]').onclick=()=>{stop=true;};
  view.querySelector('[data-start]').onclick=async()=>{
    if(running)return;running=true;stop=false;error.textContent='';
    const releaseUpdate=holdUpdates();
    const wid=view.querySelector('[data-project]').value;
    view.querySelector('[data-open]').href=`/studio/weddings/${wid}/photos`;
    view.querySelectorAll('[data-project],[data-review],[data-files],[data-urls],[data-mode]').forEach(x=>x.disabled=true);
    view.querySelector('[data-start]').hidden=true;view.querySelector('[data-stop]').hidden=false;
    try {
      for(const item of queue){
        if(stop)break;if(!['Ready','Failed'].includes(item.status))continue;
        item.status='Importing';item.message='Downloading original…';render();
        try {
          let file=item.file;
          if(!file){
            const r=await fetch('/api/imports/source',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:item.url})});
            if(!r.ok)throw new Error((await r.json()).error || 'Source download failed');
            file=await r.blob();
          }
          if(file.size>35*1024*1024)throw new Error('Photo is larger than 35 MB.');
          const bitmap=await createImageBitmap(file),scale=Math.min(1,500/Math.max(bitmap.width,bitmap.height));
          const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
          canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
          const thumb=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.8));
          if(!thumb)throw new Error('Could not create a preview.');
          const form=new FormData();form.set('full',file,item.path.split('/').pop());form.set('thumb',thumb,'thumb.jpg');form.set('filename',item.path.split('/').pop());form.set('folder_path',item.path.includes('/')?item.path.slice(0,item.path.lastIndexOf('/')):'');
          item.message='Saving original…';render();
          const result=await api(`/weddings/${wid}/imports`,{method:'POST',form});
          item.status=result.duplicate?'Already imported':'Imported';item.message='';
        }catch(e){item.status='Failed';item.message=e.message;}
        render();
      }
    }finally{
      running=false;view.querySelectorAll('[data-project],[data-review],[data-files],[data-urls],[data-mode]').forEach(x=>x.disabled=false);
      view.querySelector('[data-start]').hidden=!queue.some(x=>['Failed','Ready'].includes(x.status));view.querySelector('[data-start]').textContent='Retry / continue';view.querySelector('[data-stop]').hidden=true;
      toast(stop?'Import paused. You can continue.':'Import finished. Review any failed files.');render();
      if(queue.every(x=>['Imported','Already imported','Skipped'].includes(x.status)))markSaved(view);
      releaseUpdate();
    }
  };
}
