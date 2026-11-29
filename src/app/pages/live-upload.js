// Project → Live tab: Live Camera Upload.
// 1. Camera logins for direct camera-to-cloud upload over FTP/FTPS (through the camera relay, see relay/).
// 2. Desktop folder sync: Chrome/Edge watches a folder (memory card, tethering or camera software output)
//    and uploads every new photo with faces found in the browser. Duplicates are skipped by file hash.
// 3. The live feed, refreshed every few seconds, and face scanning for photos the relay could not scan.
import { api, esc, toast, modal, confirmBox, copyText, field } from '../ui.js';
import { holdUpdates } from '../updates.js';
import { CAMERAS, SETUP, TIPS, fillStep } from '../live-cameras.js';

const PHOTO_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;
const ago = (ms) => {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString('en-IN');
};
const STATUS = { uploaded: 'Uploaded', duplicate: 'Duplicate skipped', failed: 'Failed', skipped: 'Skipped' };

// ---------- small IndexedDB store: the chosen folder and the files already sent, per project ----------
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('piksnic-live', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function kv(key, value) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('kv', value === undefined ? 'readonly' : 'readwrite');
    const req = value === undefined ? tx.objectStore('kv').get(key) : tx.objectStore('kv').put(value, key);
    req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
  });
}
const sha256 = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');

// ---------- desktop folder sync (one at a time; keeps running while you move around the dashboard) ----------
export const sync = {
  wid: 0, project: '', eventId: '', dir: null, running: false, paused: '', timer: 0, release: null,
  seen: new Set(), sizes: new Map(), queue: [], retry: new Map(), current: '',
  counts: { uploaded: 0, duplicates: 0, failed: 0, faces: 0 }, listeners: new Set(),
  emit() { this.listeners.forEach((f) => f()); },
};
const canWatch = () => typeof window.showDirectoryPicker === 'function';
const unloadGuard = (e) => { if (sync.running) { e.preventDefault(); e.returnValue = ''; } };

async function* walk(dir, path = '', depth = 0) {
  for await (const [name, h] of dir.entries()) {
    if (name.startsWith('.')) continue;
    if (h.kind === 'directory' && depth < 4) yield* walk(h, `${path}${name}/`, depth + 1);
    else if (h.kind === 'file' && PHOTO_EXT.test(name)) yield [`${path}${name}`, h];
  }
}

async function scanFolder() {
  if (!sync.running || sync.paused) return;
  const now = Date.now();
  try {
    for await (const [path, h] of walk(sync.dir)) {
      const f = await h.getFile();
      const key = `${path}|${f.size}|${f.lastModified}`;
      if (sync.seen.has(key) || sync.queue.some((q) => q.key === key) || sync.current === key) continue;
      // Wait until the file has stopped growing (the camera or card reader may still be writing it).
      if (now - f.lastModified < 2000 || sync.sizes.get(path) !== f.size) { sync.sizes.set(path, f.size); continue; }
      if ((sync.retry.get(key)?.at || 0) > now) continue;
      sync.queue.push({ key, path, handle: h });
    }
  } catch (e) {
    sync.paused = 'The folder can no longer be read. Choose it again.';
    console.error(e);
  }
  sync.emit();
  pump();
}

let pumping = false;
async function pump() {
  if (pumping) return; pumping = true;
  const { preparePhoto, loadFaces } = await import('../faces.js');
  loadFaces().catch(() => {});
  try {
    while (sync.running && !sync.paused && sync.queue.length) {
      const item = sync.queue.shift();
      sync.current = item.key; sync.emit();
      const r = await sendOne(item, preparePhoto);
      sync.current = '';
      if (r === 'done') { sync.seen.add(item.key); sync.retry.delete(item.key); await kv(`seen:${sync.wid}`, [...sync.seen]).catch(() => {}); }
      else if (r === 'skip') { sync.seen.add(item.key); sync.counts.failed++; }
      else { // retry later: 5 s, 10 s, 20 s … up to 5 minutes
        const n = (sync.retry.get(item.key)?.n || 0) + 1;
        sync.retry.set(item.key, { n, at: Date.now() + Math.min(300_000, 5000 * 2 ** (n - 1)) });
      }
      sync.emit();
    }
  } finally { pumping = false; }
}

async function sendOne(item, preparePhoto) {
  let file;
  try { file = await item.handle.getFile(); } catch { return 'skip'; }
  const name = item.path.split('/').pop();
  try {
    const hash = await sha256(file);
    const p = await preparePhoto(file);
    const form = new FormData();
    form.append('full', p.full, 'full.jpg'); form.append('thumb', p.thumb, 'thumb.jpg');
    form.append('faces', JSON.stringify(p.faces)); form.append('width', p.width); form.append('height', p.height);
    form.append('filename', name); form.append('event_id', sync.eventId);
    form.append('live', 'folder'); form.append('content_hash', hash);
    if (p.faceError) form.append('faces_failed', '1');
    if (file.size <= 35 * 1024 * 1024 && /^image\/(jpeg|png|webp|heic|heif|avif)$/.test(file.type || '')) form.append('original', file, name);
    const out = await api(`/weddings/${sync.wid}/photos`, { method: 'POST', form });
    if (out.duplicate) sync.counts.duplicates++; else { sync.counts.uploaded++; sync.counts.faces += p.faces.length; }
    return 'done';
  } catch (e) {
    if (e.status === 403) { sync.paused = e.message; return 'retry'; }
    if ([400, 404, 413, 415].includes(e.status)) { toast(`${name}: ${e.message}`, 'bad'); return 'skip'; }
    if (e.status) return 'retry';
    // A file that cannot be decoded is skipped; a network problem is retried.
    return navigator.onLine === false || /fetch|network/i.test(e.message) ? 'retry' : (toast(`${name}: ${e.message}`, 'bad'), 'skip');
  }
}

export async function startSync(wid, project, dir, eventId) {
  if (sync.running && sync.wid !== wid) stopSync();
  if (dir.requestPermission && (await dir.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('piksnic needs permission to read the folder.');
  Object.assign(sync, { wid, project, dir, eventId: eventId || '', running: true, paused: '', queue: [], retry: new Map(), sizes: new Map() });
  sync.seen = new Set((await kv(`seen:${wid}`).catch(() => null)) || []);
  sync.counts = { uploaded: 0, duplicates: 0, failed: 0, faces: 0 };
  await kv(`dir:${wid}`, dir).catch(() => {});
  // Files already in the folder count as "stable" right away.
  for await (const [path, h] of walk(dir)) { const f = await h.getFile(); sync.sizes.set(path, f.size); }
  sync.release = holdUpdates();
  addEventListener('beforeunload', unloadGuard);
  clearInterval(sync.timer); sync.timer = setInterval(scanFolder, 4000);
  scanFolder();
}
export function stopSync() {
  clearInterval(sync.timer);
  sync.running = false; sync.queue = []; sync.paused = '';
  sync.release?.(); sync.release = null;
  removeEventListener('beforeunload', unloadGuard);
  sync.emit();
}

// One-time folder upload for browsers without folder access (Firefox, Safari): same duplicate checks.
async function uploadFolderOnce(wid, files, eventId, onProgress) {
  const { preparePhoto } = await import('../faces.js');
  const prev = { ...sync, counts: sync.counts };
  sync.wid = wid; sync.eventId = eventId || '';
  let done = 0;
  const release = holdUpdates();
  try {
    for (const f of files) {
      const r = await sendOne({ path: f.webkitRelativePath || f.name, handle: { getFile: async () => f } }, preparePhoto);
      if (r === 'retry') await sendOne({ path: f.webkitRelativePath || f.name, handle: { getFile: async () => f } }, preparePhoto);
      onProgress(++done, files.length);
    }
  } finally { release(); if (prev.running) Object.assign(sync, { wid: prev.wid, eventId: prev.eventId }); }
}

// ---------- the tab ----------
export async function liveTab(el, d) {
  const w = d.wedding;
  const evName = Object.fromEntries(d.events.map((e) => [e.id, e.name]));
  const sectionSelect = (cls, value = '') => `<select class="${cls}" aria-label="Section"><option value="">No section</option>${d.events.map((e) => `<option value="${e.id}" ${String(value) === String(e.id) ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>`;
  let data = await api(`/weddings/${w.id}/live`);
  let brand = localStorage.getItem('pk-live-brand') || 'Canon';
  let scanning = false;

  el.innerHTML = `
  <div class="live-lock" hidden></div>
  <div class="stats live-stats"></div>
  <div class="cards2 live-cards">
    <section class="card live-ftp">
      <h3>Camera to cloud <span class="badge">FTP · FTPS</span></h3>
      <p class="muted">The camera sends every photo as you shoot, over the venue Wi-Fi or your phone’s hotspot. No laptop needed. Make one login per camera.</p>
      <div class="live-server"></div>
      <div class="live-sources"></div>
      <button class="btn dark sm" data-add-source>Add camera login</button>
    </section>
    <section class="card live-folder">
      <h3>Desktop folder sync</h3>
      <p class="muted">For cameras without FTP: shoot tethered or copy cards into a folder on your computer. piksnic uploads each new photo from that folder automatically while this browser stays open.</p>
      <div class="live-sync"></div>
    </section>
  </div>
  <section class="card">
    <div class="live-head"><h3>Live feed</h3><span class="small muted live-faces"></span></div>
    <div class="live-feed"></div>
  </section>
  <section class="card live-guide">
    <div class="live-head"><h3>Camera setup</h3><a class="link small" href="/live-upload" target="_blank" rel="noopener">Full guide and compatible cameras</a></div>
    <nav class="seg live-brands" role="tablist">${SETUP.map((s) => `<button role="tab" data-brand="${s.brand}">${s.brand}</button>`).join('')}</nav>
    <ol class="live-steps"></ol>
    <details class="live-compat"><summary>Compatible cameras</summary>${CAMERAS.map((c) => `<p><b>${c.brand}</b> <small class="muted">${c.protocols}</small><br>${c.builtIn.map(esc).join(', ')}${c.accessory.length ? `<br><small class="muted">With the maker’s transmitter or LAN accessory: ${c.accessory.map(esc).join(', ')}</small>` : ''}${c.note ? `<br><small class="muted">${esc(c.note)}</small>` : ''}</p>`).join('')}</details>
    <ul class="live-tips small muted">${TIPS.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
  </section>`;

  const cfg = () => data.config;
  const first = () => data.sources.find((s) => s.active) || data.sources[0];

  function renderLock() {
    const box = el.querySelector('.live-lock');
    box.hidden = data.allowed;
    box.innerHTML = data.allowed ? '' : `<p class="note">${esc(data.lockMessage)} <a class="link" href="/studio/storage" data-link>See plans</a></p>`;
  }
  function renderStats() {
    const t = data.totals;
    el.querySelector('.live-stats').innerHTML = `<div><b>${t.uploaded}</b><span>Live photos uploaded</span></div>
      <div><b>${t.duplicates}</b><span>Duplicates skipped</span></div><div><b>${t.faces}</b><span>Faces found</span></div>
      <div><b>${t.failed}</b><span>Not uploaded</span></div>`;
  }
  function renderServer() {
    const c = cfg();
    el.querySelector('.live-server').innerHTML = c.ready
      ? `<div class="live-kv"><span>Server</span><b>${esc(c.host)}</b><button class="link" data-copy="${esc(c.host)}">Copy</button>
          <span>Port</span><b>${c.port}</b><span></span>
          <span>Protocol</span><b>${c.ftps ? 'FTPS (explicit TLS) or FTP' : 'FTP'}</b><span></span>
          <span>Passive mode</span><b>On</b><span></span><span>Folder</span><b>/ (leave empty)</b><span></span></div>`
      : `<p class="note">Direct camera upload is being switched on for piksnic. You can make camera logins now; meanwhile use desktop folder sync.</p>`;
  }
  function renderSources() {
    const box = el.querySelector('.live-sources');
    if (!data.sources.length) { box.innerHTML = '<p class="small muted">No camera logins yet.</p>'; return; }
    box.innerHTML = data.sources.map((s) => `<div class="live-src ${s.active ? '' : 'off'}" data-id="${s.id}">
      <div class="live-src-head"><b>${esc(s.label)}</b>${s.event_id ? ` <span class="badge">${esc(evName[s.event_id] || 'Section')}</span>` : ''}
        <span class="badge ${s.active ? (s.last_seen_at && Date.now() - s.last_seen_at < 600000 ? 'done' : '') : ''}">${s.active ? (s.last_seen_at && Date.now() - s.last_seen_at < 600000 ? 'Connected' : 'Ready') : 'Turned off'}</span></div>
      <div class="live-kv"><span>Username</span><code>${esc(s.username)}</code><button class="link" data-copy="${esc(s.username)}">Copy</button>
        <span>Password</span><code>${esc(s.password)}</code><button class="link" data-copy="${esc(s.password)}">Copy</button></div>
      <p class="small muted">${s.uploads} uploaded · ${s.duplicates} duplicates · ${s.failures} failed · last seen ${ago(s.last_seen_at)}</p>
      <div class="row-btns"><button class="btn ghost sm" data-act="edit">Edit</button>
        <button class="btn ghost sm" data-act="toggle">${s.active ? 'Turn off' : 'Turn on'}</button>
        <button class="btn ghost sm" data-act="regen">New password</button>
        <button class="btn ghost sm" data-act="copyall">Copy settings</button>
        <button class="link danger-link small" data-act="del">Delete</button></div></div>`).join('');
  }
  function renderSteps() {
    const s = first(), c = cfg();
    const set = SETUP.find((x) => x.brand === brand) || SETUP[0];
    el.querySelectorAll('[data-brand]').forEach((b) => { b.classList.toggle('on', b.dataset.brand === set.brand); b.setAttribute('aria-selected', b.dataset.brand === set.brand); });
    el.querySelector('.live-steps').innerHTML = set.steps.map((t) => `<li>${esc(fillStep(t, { host: c.host, port: c.port, ftps: c.ftps, user: s?.username, pass: s?.password }))}</li>`).join('');
  }
  function renderSync() {
    const box = el.querySelector('.live-sync');
    const mine = sync.running && sync.wid === w.id;
    if (mine) {
      const c = sync.counts;
      box.innerHTML = `<p class="live-on"><i></i>${sync.paused ? 'Paused' : sync.current ? 'Uploading…' : 'Watching'} <b>${esc(sync.dir?.name || 'folder')}</b>${sync.eventId ? ` → ${esc(evName[sync.eventId] || '')}` : ''}</p>
        ${sync.paused ? `<p class="note">${esc(sync.paused)}</p>` : ''}
        <p class="small muted">${c.uploaded} uploaded · ${c.duplicates} duplicates skipped · ${c.faces} faces · ${c.failed} failed${sync.queue.length ? ` · ${sync.queue.length} waiting` : ''}${sync.retry.size ? ` · ${sync.retry.size} will retry` : ''}</p>
        <p class="small muted">Keep this browser tab open. You can use other parts of piksnic meanwhile.</p>
        <div class="row-btns">${sync.paused ? '<button class="btn dark sm" data-sync="resume">Resume</button>' : ''}<button class="btn ghost sm" data-sync="stop">Stop sync</button></div>`;
    } else if (sync.running) {
      box.innerHTML = `<p class="note">Folder sync is running for ${esc(sync.project)}. Stop it there first, or <button class="link" data-sync="stop">stop it now</button>.</p>`;
    } else if (canWatch()) {
      box.innerHTML = `<label class="small">Upload into ${sectionSelect('sync-ev')}</label>
        <div class="row-btns"><button class="btn dark sm" data-sync="pick">Choose folder and start</button><button class="btn ghost sm" data-sync="last" hidden>Resume last folder</button></div>
        <p class="small muted">Works in Chrome or Edge on Windows and Mac. Point it at the folder your camera software or card reader writes to (subfolders included). Photos already in the folder are uploaded too; ones piksnic already has are skipped.</p>`;
      kv(`dir:${w.id}`).then((h) => { const b = box.querySelector('[data-sync="last"]'); if (h && b) { b.hidden = false; b.textContent = `Resume “${h.name}”`; b.onclick = () => begin(h); } }).catch(() => {});
    } else {
      box.innerHTML = `<p class="note">Continuous folder sync needs Chrome or Edge on a computer. In this browser you can upload a whole folder once (photos piksnic already has are skipped).</p>
        <label class="small">Upload into ${sectionSelect('sync-ev')}</label>
        <label class="btn dark sm" tabindex="0" role="button">Upload a folder<input type="file" webkitdirectory multiple hidden class="sync-once" /></label><p class="small muted sync-once-msg"></p>`;
    }
  }
  function renderFeed() {
    const box = el.querySelector('.live-feed');
    el.querySelector('.live-faces').textContent = data.pending.length ? `Scanning faces in ${data.pending.length} photo${data.pending.length === 1 ? '' : 's'}…` : '';
    if (!data.recent.length) { box.innerHTML = '<p class="small muted">Photos appear here the moment they arrive from a camera or synced folder.</p>'; return; }
    box.innerHTML = `<div class="live-list">${data.recent.map((r) => `<div class="live-item ${r.status}">
      ${r.photo_id ? `<img src="/api/photos/${r.photo_id}/thumb" alt="" loading="lazy" width="48" height="48">` : '<span class="live-ph"></span>'}
      <div class="grow"><b>${esc(r.filename || 'Photo')}</b><small>${r.via === 'ftp' ? esc(r.source || 'Camera') : 'Folder sync'} · ${STATUS[r.status] || r.status}${r.status === 'uploaded' ? ` · ${r.faces} face${r.faces === 1 ? '' : 's'}` : ''}${r.message ? ` · ${esc(r.message)}` : ''}</small></div>
      <small class="muted">${ago(r.created_at)}</small></div>`).join('')}</div>`;
  }
  const renderAll = () => { renderLock(); renderStats(); renderServer(); renderSources(); renderSteps(); renderSync(); renderFeed(); };
  renderAll();

  async function begin(handle) {
    try { await startSync(w.id, w.couple, handle, el.querySelector('.sync-ev')?.value || ''); toast('Folder sync started'); }
    catch (e) { if (e.name !== 'AbortError') toast(e.message, 'bad'); }
    renderSync();
  }
  async function scanPending() {
    if (scanning || !data.pending.length) return;
    scanning = true;
    const release = holdUpdates();
    try {
      const { loadFaces, photoDescriptors } = await import('../faces.js');
      await loadFaces();
      for (const id of data.pending.slice(0, 20)) {
        if (!el.isConnected) break;
        try {
          const r = await fetch(`/api/photos/${id}/full`); if (!r.ok) continue;
          await api(`/photos/${id}/faces`, { method: 'POST', body: { faces: await photoDescriptors(await r.blob()) } });
        } catch { /* tried again on the next refresh */ }
      }
    } catch { /* face recognition could not load here */ } finally { release(); scanning = false; }
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-brand]');
    if (!t) return;
    if (t.dataset.copy) return copyText(t.dataset.copy, 'Copied');
    if (t.dataset.brand) { brand = t.dataset.brand; localStorage.setItem('pk-live-brand', brand); return renderSteps(); }
    if (t.dataset.sync === 'pick') { try { await begin(await window.showDirectoryPicker({ id: 'piksnic-live', mode: 'read' })); } catch (ex) { if (ex.name !== 'AbortError') toast(ex.message, 'bad'); } return; }
    if (t.dataset.sync === 'stop') { stopSync(); toast('Folder sync stopped'); return renderSync(); }
    if (t.dataset.sync === 'resume') { sync.paused = ''; scanFolder(); return renderSync(); }
    if (t.hasAttribute('data-add-source')) return editSource();
    const row = t.closest('.live-src');
    if (!row || !t.dataset.act) return;
    const s = data.sources.find((x) => x.id === +row.dataset.id);
    if (t.dataset.act === 'edit') return editSource(s);
    if (t.dataset.act === 'toggle') await api(`/live/sources/${s.id}`, { method: 'PATCH', body: { active: !s.active } });
    if (t.dataset.act === 'regen') {
      if (!(await confirmBox(`Make a new password for ${s.label}? The camera must be updated with it before it can send again.`, 'New password'))) return;
      await api(`/live/sources/${s.id}`, { method: 'PATCH', body: { regenerate: true } }); toast('New password made');
    }
    if (t.dataset.act === 'copyall') {
      const c = cfg();
      return copyText(`piksnic camera upload (${w.couple} · ${s.label})\nServer: ${c.host || '(being set up)'}\nPort: ${c.port}\nProtocol: ${c.ftps ? 'FTPS (explicit) or FTP' : 'FTP'}\nPassive mode: On\nUsername: ${s.username}\nPassword: ${s.password}`, 'Camera settings copied');
    }
    if (t.dataset.act === 'del') {
      if (!(await confirmBox(`Delete the camera login ${s.label}? Photos it already sent stay in the project.`, 'Delete'))) return;
      await api(`/live/sources/${s.id}`, { method: 'DELETE' });
    }
    await reload();
  });
  el.addEventListener('change', async (e) => {
    if (!e.target.classList.contains('sync-once')) return;
    const files = [...e.target.files].filter((f) => PHOTO_EXT.test(f.name));
    const msg = el.querySelector('.sync-once-msg');
    if (!files.length) { msg.textContent = 'No photos found in that folder.'; return; }
    await uploadFolderOnce(w.id, files, el.querySelector('.sync-ev')?.value || '', (n, total) => { msg.textContent = `Uploaded ${n} of ${total}…`; });
    msg.textContent = `Done: ${files.length} photos checked.`; reload();
  });

  function editSource(s) {
    modal({
      title: s ? 'Edit camera login' : 'New camera login',
      html: `${field('Name', 'label', { value: s?.label || '', placeholder: `Camera ${data.sources.length + 1} (e.g. Rahul · R6 Mark II)` })}
        <label class="field"><span>Upload into section</span>${sectionSelect('src-ev', s?.event_id || '')}</label>
        <p class="small muted">Each login only uploads into this project. Turn it off or delete it after the event.</p>`,
      submitLabel: s ? 'Save' : 'Make login',
      onSubmit: async (values, form) => {
        const body = { label: values.label, event_id: form.querySelector('.src-ev').value };
        if (s) await api(`/live/sources/${s.id}`, { method: 'PATCH', body });
        else await api(`/weddings/${w.id}/live/sources`, { method: 'POST', body });
        await reload();
      },
    });
  }
  async function reload() {
    try { data = await api(`/weddings/${w.id}/live`); } catch { return; }
    if (!el.isConnected) return;
    renderLock(); renderStats(); renderServer(); renderSources(); renderSteps(); renderFeed();
    scanPending();
  }

  const onSync = () => { if (el.isConnected) renderSync(); else sync.listeners.delete(onSync); };
  sync.listeners.add(onSync);
  scanPending();
  // Real-time feed: refresh every 5 seconds while the tab is open and visible.
  const timer = setInterval(() => {
    if (!el.isConnected) { clearInterval(timer); sync.listeners.delete(onSync); return; }
    if (document.visibilityState === 'visible') reload();
  }, 5000);
}
