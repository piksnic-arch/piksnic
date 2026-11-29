import { api, esc, toast } from '../ui.js';
import { holdUpdates, markSaved } from '../updates.js';
import { detectMedia, importPath, rawPhoto, unsupportedMedia, IMPORT_LIMIT } from '../import-types.js';
import { photoBitmap } from '../photo-input.js';

const FINAL = ['Imported','Already imported','Failed','Skipped'];
const folderOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const nameOf = p => p.split('/').pop();

export async function importsView(view) {
  const {weddings} = await api('/overview');
  view.innerHTML = `<div class="pad import-workspace"><div class="head-row"><div><p class="eyebrow">Bring your work home</p><h1 class="display">Import <em>everything.</em></h1></div></div><p class="lead muted">Photos, videos, ZIPs, folders and public links. File types are detected automatically, ZIPs are unpacked and folder structure is kept.</p>
    ${!weddings.length ? `<section class="card tool-empty"><h2 class="display">Start with a project.</h2><p class="muted">Create a project, then bring its photos here.</p><a href="/studio/weddings" data-link class="btn dark">Go to projects</a></section>` : `<section class="card">
    <label class="field"><span>Import into project</span><select data-project>${weddings.map(w=>`<option value="${w.id}">${esc(w.couple)}</option>`).join('')}</select></label>
    <div class="import-drop" data-drop><b>Drop files, folders or ZIPs here</b><p class="small muted">Or choose them from your device.</p>
      <div class="btns"><label class="btn ghost">Choose files<input type="file" multiple hidden data-pick></label><label class="btn ghost">Choose folder<input type="file" webkitdirectory multiple hidden data-files></label></div>
      <p class="small muted" data-picked></p></div>
    <label class="field"><span>Or paste links, one per line</span><textarea data-urls rows="4" placeholder="https://drive.google.com/file/d/…/view&#10;https://www.dropbox.com/scl/fi/…/wedding.zip?dl=0&#10;https://yourstudio.pixieset.com/…"></textarea></label>
    <details class="import-note"><summary><b>What can I import?</b></summary><p class="small">Photos: JPG, PNG, WebP, GIF, BMP, AVIF, HEIC/HEIF and TIFF. Videos: MP4, WebM and MOV (need cloud storage). ZIP exports up to 100 MB are unpacked in your browser. Links: public Google Drive, Dropbox and OneDrive files or ZIPs, and public download links from Pixieset, Pic-Time, ShootProof, SmugMug and Zenfolio. Export camera RAW files as TIFF or JPEG first. Private accounts and cloud folders need a downloaded ZIP or folder. Originals stay unchanged and count towards your plan.</p></details>
    <div class="btns"><button class="btn dark" data-start>Start import</button><button class="btn ghost" data-stop hidden>Pause</button></div><p role="alert" class="form-error" data-error></p></section>
    <section class="card" data-results hidden><div class="head-row"><h2 class="h2">Import progress</h2><span data-progress class="muted small"></span></div><progress max="1" value="0" data-bar></progress><div data-queue></div><a class="btn ghost" data-open href="/studio/weddings/${weddings[0].id}/photos" data-link>Open project photos</a></section>`}</div>`;
  if (!weddings.length) return;
  const $ = s => view.querySelector(s), error = $('[data-error]');
  let picked = [], queue = [], running = false, stop = false;
  const addPicked = files => { picked.push(...files.map(file => ({ file, path: file.webkitRelativePath || file.relPath || file.name }))); $('[data-picked]').textContent = `${picked.length} item${picked.length === 1 ? '' : 's'} ready`; };
  $('[data-pick]').onchange = e => { addPicked([...e.target.files]); e.target.value = ''; };
  $('[data-files]').onchange = e => { addPicked([...e.target.files]); e.target.value = ''; };
  const drop = $('[data-drop]');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('on'); };
  drop.ondragleave = () => drop.classList.remove('on');
  drop.ondrop = async e => {
    e.preventDefault(); drop.classList.remove('on');
    const walk = async (entry, prefix = '') => {
      if (entry.isFile) return [await new Promise((ok, bad) => entry.file(f => { f.relPath = prefix + f.name; ok(f); }, bad))];
      const reader = entry.createReader(), out = [];
      for (;;) { const batch = await new Promise((ok, bad) => reader.readEntries(ok, bad)); if (!batch.length) break; for (const x of batch) out.push(...await walk(x, prefix + entry.name + '/')); }
      return out;
    };
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    try { addPicked(entries.length ? (await Promise.all(entries.map(x => walk(x)))).flat() : [...e.dataTransfer.files]); }
    catch { error.textContent = 'This folder could not be read. Use “Choose folder” instead.'; }
  };
  const render = () => {
    $('[data-results]').hidden = false;
    $('[data-queue]').innerHTML = queue.slice(0, 500).map(x => `<div class="import-row"><span>${esc(x.path)}</span><small class="${x.status === 'Failed' ? 'warn' : 'muted'}">${esc(x.kind && x.status === 'Imported' ? `Imported ${x.kind}` : x.message || x.status)}</small></div>`).join('') + (queue.length > 500 ? `<p class="small muted">and ${queue.length - 500} more…</p>` : '');
    const done = queue.filter(x => FINAL.includes(x.status)).length, n = s => queue.filter(x => x.status === s).length;
    $('[data-progress]').textContent = `${done} / ${queue.length} · ${n('Imported')} imported · ${n('Already imported')} already there · ${n('Skipped')} skipped · ${n('Failed')} failed`;
    $('[data-bar]').max = queue.length || 1; $('[data-bar]').value = done;
  };
  const add = item => { if (queue.length >= IMPORT_LIMIT) throw new Error('Import up to 1,000 items at a time.'); queue.push(item); };
  // Turns a file into an import item; ZIPs are expanded in place, keeping their inner paths.
  const expand = async (item, depth = 0) => {
    item.status = 'Checking'; item.message = 'Detecting file type…'; render();
    importPath(item.path);
    const type = detectMedia(await item.file.slice(0, 4096).arrayBuffer());
    if (!type || rawPhoto(item.path)) { item.status = 'Skipped'; item.message = unsupportedMedia; return; }
    if (type.kind !== 'zip') { item.type = type; item.status = 'Ready'; item.message = ''; return; }
    if (depth > 1) { item.status = 'Skipped'; item.message = 'ZIPs nested more than two levels are skipped.'; return; }
    item.message = 'Unpacking ZIP…'; render();
    const { extractZip } = await import('../import-zip.js');
    const files = await extractZip(item.file, (a, b) => { item.message = `Unpacking ZIP ${a}/${b}…`; render(); });
    const base = folderOf(item.path);
    item.status = 'Imported'; item.kind = `ZIP (${files.length} files)`;
    for (const f of files) { const child = { file: f.file, path: (base ? base + '/' : '') + f.path, status: 'Queued' }; add(child); }
  };
  const fromLink = async item => {
    item.status = 'Checking'; item.message = 'Downloading…'; render();
    const r = await fetch('/api/imports/source', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: item.url }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Download failed.');
    if (/json/.test(r.headers.get('content-type') || '')) {
      const { entries } = await r.json();
      item.status = 'Imported'; item.kind = `gallery (${entries.length} downloads)`;
      for (const e of entries) add({ url: e.url, prefix: item.prefix, path: e.url, status: 'Queued' });
      return;
    }
    const name = decodeURIComponent(r.headers.get('x-import-filename') || 'import');
    item.file = new File([await r.blob()], name); item.path = (item.prefix ? item.prefix + '/' : '') + name; delete item.url;
    await expand(item);
  };
  const thumbOf = async file => {
    const bitmap = await photoBitmap(file), scale = Math.min(1, 500 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const size = { width: bitmap.width, height: bitmap.height }; bitmap.close?.();
    const thumb = await new Promise(ok => canvas.toBlob(ok, 'image/jpeg', 0.8));
    if (!thumb) throw new Error('Could not create a preview.');
    return { thumb, ...size };
  };
  const send = async (item, wid) => {
    const { file, path, type } = item, filename = nameOf(path), folder = folderOf(path);
    if (type.kind === 'video') {
      item.message = 'Uploading video…'; render();
      const q = new URLSearchParams({ title: filename.replace(/\.[^.]+$/, '') || 'Video', format: type.ext, folder_path: folder, filename });
      const r = await fetch(`/api/weddings/${wid}/videos?${q}`, { method: 'POST', body: file, headers: { 'content-type': type.mime } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || 'Video upload failed.');
      return body;
    }
    item.message = 'Preparing preview…'; render();
    const { thumb, width, height } = await thumbOf(file);
    const form = new FormData();
    form.set('full', new File([file], filename, { type: type.mime })); form.set('thumb', thumb, 'thumb.jpg');
    form.set('filename', filename); form.set('folder_path', folder); form.set('width', String(width)); form.set('height', String(height));
    item.message = 'Saving original…'; render();
    return api(`/weddings/${wid}/imports`, { method: 'POST', form });
  };
  $('[data-stop]').onclick = () => { stop = true; $('[data-stop]').textContent = 'Pausing…'; };
  $('[data-start]').onclick = async () => {
    if (running) return; error.textContent = '';
    const fresh = [];
    try {
      for (const line of $('[data-urls]').value.split('\n').map(s => s.trim()).filter(Boolean)) {
        const split = line.indexOf(' | '), url = split < 0 ? line : line.slice(split + 3).trim(), prefix = split < 0 ? '' : line.slice(0, split).trim();
        let u; try { u = new URL(url); } catch { throw new Error(`Not a link: ${url.slice(0, 80)}`); }
        if (u.protocol !== 'https:') throw new Error('Links must start with https://');
        if (prefix) importPath(prefix);
        fresh.push({ url, prefix, path: url, status: 'Queued' });
      }
      fresh.push(...picked.map(x => ({ ...x, status: 'Queued' })));
      if (!fresh.length && !queue.some(x => ['Failed','Ready','Queued','Checking','Importing'].includes(x.status))) throw new Error('Choose files or paste a link first.');
      if (queue.length + fresh.length > IMPORT_LIMIT) throw new Error('Import up to 1,000 items at a time.');
    } catch (e) { error.textContent = e.message; return; }
    queue.push(...fresh); picked = []; $('[data-urls]').value = ''; $('[data-picked]').textContent = '';
    running = true; stop = false;
    const release = holdUpdates(), wid = $('[data-project]').value;
    $('[data-open]').href = `/studio/weddings/${wid}/photos`;
    view.querySelectorAll('[data-project],[data-pick],[data-files],[data-urls]').forEach(x => x.disabled = true);
    $('[data-start]').hidden = true; $('[data-stop]').hidden = false; $('[data-stop]').textContent = 'Pause';
    try {
      for (let i = 0; i < queue.length && !stop; i++) {
        const item = queue[i];
        if (FINAL.includes(item.status) && item.status !== 'Failed') continue;
        try {
          if (item.status === 'Failed' || item.status === 'Importing' || item.status === 'Checking') item.status = item.type ? 'Ready' : 'Queued';
          if (item.url) await fromLink(item);
          else if (!item.type) await expand(item);
          if (item.status !== 'Ready') { render(); continue; }
          item.status = 'Importing'; render();
          const result = await send(item, wid);
          item.status = result.duplicate ? 'Already imported' : 'Imported'; item.kind = item.type.kind; item.message = '';
        } catch (e) { item.status = 'Failed'; item.message = e.message; }
        render();
      }
    } finally {
      running = false; view.querySelectorAll('[data-project],[data-pick],[data-files],[data-urls]').forEach(x => x.disabled = false);
      const left = queue.some(x => !FINAL.includes(x.status) || x.status === 'Failed'), failed = queue.some(x => x.status === 'Failed');
      $('[data-start]').hidden = false; $('[data-start]').textContent = left ? 'Retry / continue' : 'Start import'; $('[data-stop]').hidden = true;
      render(); toast(stop ? 'Import paused. Press continue to resume.' : failed ? 'Import finished. Some items failed; you can retry them.' : 'Import finished.', failed ? 'bad' : undefined);
      if (!left) markSaved(view);
      release();
    }
  };
}
