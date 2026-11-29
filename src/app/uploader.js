// High-speed photo uploader (Photos tab and desktop folder sync).
// Pipeline per photo: hash (duplicate check) → prepare in a Web Worker (4K display copy + preview) → upload the
// display copy straight to the bucket → confirm → in the background: the untouched original, then faces.
// Several photos move through each stage at once; every network step retries with backoff and waits while offline.
// Resume: photos already in the project are recognised by their content and skipped, so choosing the same photos
// again after a closed tab finishes only what is missing (including originals still to send).
// See worker/fast-upload.js for the server side.

import { api } from './ui.js';
import { encodePhoto, sha256Hex, PROFILES } from './photo-encode.js';

const UPLOADS = 6;          // photos uploading at once (each = 2 parallel PUTs)
const PROXY_UPLOADS = 3;    // standard upload path (goes through the server)
const ORIGINAL_MAX = 35 * 1024 * 1024;
const ORIGINAL_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Web Worker pool ----------
let pool = null;
function workers() {
  if (pool) return pool;
  const n = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
  pool = { list: [], next: 0, seq: 0, waiting: new Map() };
  try {
    if (typeof OffscreenCanvas === 'undefined') throw new Error('no OffscreenCanvas');
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./upload-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = ({ data }) => { const cb = pool.waiting.get(data.id); pool.waiting.delete(data.id); cb?.(data); };
      w.onerror = (e) => console.error('upload worker', e.message);
      pool.list.push(w);
    }
  } catch { pool.list = []; }
  pool.size = pool.list.length || 2;
  return pool;
}
function inWorker(msg) {
  const p = workers();
  if (!p.list.length) return null;
  const id = ++p.seq, w = p.list[p.next++ % p.list.length];
  return new Promise((res) => { p.waiting.set(id, res); w.postMessage({ ...msg, id }); });
}
async function hashFile(file) {
  const r = await inWorker({ op: 'hash', file });
  if (r?.hash) return r.hash;
  return sha256Hex(file);
}
async function prepareFile(file, profile) {
  const r = await inWorker({ op: 'prepare', file, profile });
  if (r && r.full) return r;
  if (r?.error) throw new Error(r.error);
  // Not decodable in a worker (HEIC, TIFF) or no worker support: decode on the page.
  const { photoBitmap } = await import('./photo-input.js');
  const img = await photoBitmap(file);
  try { return await encodePhoto(img, PROFILES[profile]); } finally { img.close?.(); }
}

// ---------- background faces (one photo at a time, shared by every uploader on the page) ----------
const live = new Set(); // upload sessions on this page
const faces = { queue: [], running: false, done: 0, failed: 0, listeners: new Set(), queued: new Set() };
export const faceStatus = () => ({ waiting: faces.queue.length + (faces.running ? 1 : 0), done: faces.done, failed: faces.failed });
export const onFaces = (f) => { faces.listeners.add(f); return () => faces.listeners.delete(f); };
const faceEmit = () => faces.listeners.forEach((f) => f());
// source: the local file (fastest) or null to read the stored display copy.
export function queueFaces(list) {
  for (const x of list) if (!faces.queued.has(x.id)) { faces.queued.add(x.id); faces.queue.push(x); }
  faceEmit(); runFaces();
}
async function runFaces() {
  if (faces.running) return;
  faces.running = true;
  try {
    const { loadFaces, photoDescriptors } = await import('./faces.js');
    try { await loadFaces(); } catch { faces.failed += faces.queue.length; faces.queue.forEach((x) => x.done?.(-1)); faces.queue = []; return; }
    while (faces.queue.length) {
      // Uploading comes first: faces wait while display copies are still being prepared and sent.
      while ([...live].some((u) => u.displayBusy())) await sleep(500);
      const x = faces.queue.shift();
      faceEmit();
      try {
        let src = x.source;
        if (!src) { const r = await fetch(`/api/photos/${x.id}/full`); if (!r.ok) throw new Error('Photo could not be loaded'); src = await r.blob(); }
        const codes = await photoDescriptors(src);
        await retry(() => api(`/photos/${x.id}/faces`, { method: 'POST', body: { faces: codes } }));
        faces.done++; x.done?.(codes.length);
      } catch { faces.failed++; x.done?.(-1); }
      finally { faces.queued.delete(x.id); }
      await sleep(0);
    }
  } finally { faces.running = false; faceEmit(); }
}

// ---------- retries ----------
const retryable = (e) => !e.status || e.status >= 500 || [408, 425, 429].includes(e.status);
async function online() { while (navigator.onLine === false) await new Promise((r) => addEventListener('online', r, { once: true })); }
async function retry(fn, { tries = 6, onRetry, gate } = {}) {
  for (let n = 0; ; n++) {
    await online(); if (gate) await gate();
    try { return await fn(); } catch (e) {
      if (!retryable(e) || n >= tries - 1) throw e;
      onRetry?.(e);
      await sleep(Math.min(30_000, 1000 * 2 ** n) * (0.75 + Math.random() * 0.5));
    }
  }
}
class HttpFail extends Error { constructor(status, message) { super(message); this.status = status; } }
async function put(url, blob, type) {
  let r;
  try { r = await fetch(url, { method: 'PUT', body: blob, headers: { 'content-type': type } }); }
  catch { throw Object.assign(new HttpFail(0, 'Network problem while uploading.'), { direct: true }); }
  if (!r.ok) throw new HttpFail(r.status, `Storage answered ${r.status}.`);
}
const originalType = (f) => {
  const t = String(f.type || '').toLowerCase();
  if (Object.values(ORIGINAL_TYPES).includes(t)) return t;
  return ORIGINAL_TYPES[String(f.name || '').split('.').pop().toLowerCase()] || '';
};

// ---------- one upload session ----------
// wid: project; eventId: section; via: '' or 'folder' (desktop folder sync); onChange: called on progress.
export function createUploader({ wid, eventId = '', via = '', onChange = () => {} }) {
  const items = [];
  const s = {
    wid, items, mode: '', paused: false, stopped: '', started: 0, finished: 0, bytes: 0,
    active: { hash: 0, prep: 0, up: 0, orig: 0 }, checking: false, directOk: 0, directFails: 0,
  };
  let tick = 0;
  const emit = () => { if (!tick) tick = setTimeout(() => { tick = 0; onChange(s); save(); }, 120); };
  const gate = async () => { while (s.paused && !s.stopped) await sleep(300); if (s.stopped) throw new HttpFail(-1, s.stopped); };
  const key = `pk-upload:${wid}`;
  const save = () => {
    const st = stats();
    try {
      if (st.remaining || st.originalsLeft) localStorage.setItem(key, JSON.stringify({ total: st.total, done: st.done + st.duplicates, at: Date.now() }));
      else localStorage.removeItem(key);
    } catch {}
  };

  function stats() {
    const c = { total: items.length, done: 0, duplicates: 0, failed: 0, retrying: 0, remaining: 0, originalsLeft: 0, originalsDone: 0, facesDone: 0, facesWaiting: 0 };
    for (const it of items) {
      if (it.state === 'done') c.done++; else if (it.state === 'duplicate') c.duplicates++; else if (it.state === 'failed') c.failed++; else c.remaining++;
      if (it.retrying) c.retrying++;
      if (it.orig === 'wait' || it.orig === 'run') c.originalsLeft++; else if (it.orig === 'done') c.originalsDone++;
      if (it.faces === 'done') c.facesDone++; else if (it.faces === 'wait') c.facesWaiting++;
    }
    const secs = ((s.finished || Date.now()) - s.started) / 1000;
    c.seconds = secs; c.mbps = secs > 0 ? s.bytes / 1e6 / secs : 0;
    const rate = secs > 2 ? (c.done + c.duplicates) / secs : 0;
    c.eta = rate > 0 && c.remaining ? Math.round(c.remaining / rate) : null;
    return c;
  }

  function add(files, extra = {}) {
    const added = [], fresh = !s.started || s.finished;
    // A new batch after the last one finished: counts start again.
    if (fresh && !busy()) items.length = 0;
    for (const f of files) {
      const file = f.file || f;
      const it = { file, name: f.name || file.name || 'photo.jpg', state: 'queued', orig: 'none', faces: 'none', ...extra };
      it.promise = new Promise((r) => { it.resolve = r; });
      items.push(it); added.push(it);
    }
    if (fresh) { s.started = Date.now(); s.finished = 0; s.bytes = 0; }
    s.stopped = '';
    addEventListener('beforeunload', guard);
    pump();
    return added;
  }
  const guard = (e) => { if (busy()) { e.preventDefault(); e.returnValue = ''; } };
  const busy = () => items.some((it) => !['done', 'duplicate', 'failed'].includes(it.state) || it.orig === 'wait' || it.orig === 'run');
  const finish = (it, state, extra = {}) => {
    Object.assign(it, { state, retrying: false, prep: null }, extra);
    it.resolve({ state, id: it.id, error: it.error, status: it.status });
  };

  function pump() {
    if (s.stopped) return;
    const P = workers().size, upMax = s.mode === 'proxy' ? PROXY_UPLOADS : UPLOADS;
    // 1. hash
    for (const it of items) {
      if (s.paused || s.active.hash >= P) break;
      if (it.state !== 'queued') continue;
      it.state = 'hashing'; s.active.hash++;
      hashFile(it.file).then((h) => { it.hash = h; it.state = 'hashed'; }, (e) => finish(it, 'failed', { error: e.message }))
        .finally(() => { s.active.hash--; pump(); });
    }
    // 2. duplicate check, many at once
    const hashed = items.filter((it) => it.state === 'hashed');
    if (hashed.length && !s.checking && (hashed.length >= 100 || !items.some((it) => it.state === 'queued' || it.state === 'hashing') || !s.mode)) checkBatch(hashed.slice(0, 500));
    // 3. prepare (bounded so prepared copies don't pile up in memory)
    const ready = items.filter((it) => it.state === 'prepared').length;
    for (const it of items) {
      if (s.paused || s.active.prep >= P || ready + s.active.prep >= upMax * 2 + P) break;
      if (it.state !== 'ready') continue;
      it.state = 'preparing'; s.active.prep++;
      const profile = s.mode;
      prepareFile(it.file, profile).then((p) => { it.prep = { ...p, profile }; it.state = 'prepared'; }, (e) => finish(it, 'failed', { error: e.message }))
        .finally(() => { s.active.prep--; pump(); });
    }
    // 4. upload display copies
    for (const it of items) {
      if (s.paused || s.active.up >= upMax) break;
      if (it.state !== 'prepared') continue;
      it.state = 'uploading'; s.active.up++;
      uploadOne(it).catch((e) => {
        if (e.status === 403) stop(e.message);
        finish(it, 'failed', { error: e.message, status: e.status });
      }).finally(() => { s.active.up--; pump(); });
    }
    // 5. originals: one at a time while display copies are still going, then full speed
    const displayLeft = items.some((it) => !['done', 'duplicate', 'failed'].includes(it.state));
    const origMax = displayLeft ? 1 : UPLOADS;
    for (const it of items) {
      if (s.paused || s.active.orig >= origMax) break;
      if (it.orig !== 'wait') continue;
      it.orig = 'run'; s.active.orig++;
      sendOriginal(it).then(() => { it.orig = 'done'; }, (e) => { it.orig = e.status === -1 ? 'wait' : 'failed'; })
        .finally(() => { s.active.orig--; pump(); });
    }
    if (!busy() && !s.finished) { s.finished = Date.now(); removeEventListener('beforeunload', guard); }
    emit();
  }

  async function checkBatch(list) {
    s.checking = true;
    list.forEach((it) => { it.state = 'checking'; });
    try {
      const out = await retry(() => api(`/weddings/${wid}/uploads/check`, { method: 'POST', body: { hashes: list.map((it) => it.hash) } }), { gate });
      if (!s.mode) s.mode = out.direct ? 'direct' : 'proxy';
      const have = new Map(out.existing.map((x) => [x.hash, x]));
      const seen = new Set(items.filter((it) => it.hash && !list.includes(it) && it.state !== 'failed').map((it) => it.hash));
      for (const it of list) {
        const x = have.get(it.hash);
        if (x) { it.id = x.id; if (!x.original && s.mode === 'direct' && wantOriginal(it)) it.orig = 'wait'; finish(it, 'duplicate'); }
        else if (seen.has(it.hash)) finish(it, 'duplicate');
        else { it.state = 'ready'; seen.add(it.hash); }
      }
    } catch (e) {
      list.forEach((it) => { it.state = 'hashed'; });
      if (e.status === -1) return;
      if (e.status === 403 || e.status === 404) stop(e.message);
      else { s.checking = false; await sleep(3000); }
    } finally { s.checking = false; pump(); }
  }

  const wantOriginal = (it) => it.file instanceof Blob && it.file.size <= ORIGINAL_MAX && !!originalType(it.file);

  async function uploadOne(it) {
    await retry(async () => {
      await gate();
      if (it.prep.profile !== s.mode) it.prep = { ...(await prepareFile(it.file, s.mode)), profile: s.mode };
      if (s.mode === 'proxy') return proxyUpload(it);
      const st = await api(`/weddings/${wid}/uploads/start`, { method: 'POST', body: { hash: it.hash, filename: it.name, via } });
      if (st.duplicate) {
        it.id = st.id;
        if (!st.original && wantOriginal(it)) it.orig = 'wait';
        return finish(it, 'duplicate');
      }
      try {
        // Each file retries on its own, so one dropped request doesn't restart the whole photo.
        const putRetry = (url, blob) => retry(() => put(url, blob, 'image/jpeg'), { tries: 4, gate, onRetry: (e) => { if (e.direct && !s.directOk && ++s.directFails >= 3) throw e; } });
        await Promise.all([putRetry(st.put.full, it.prep.full), putRetry(st.put.thumb, it.prep.thumb)]);
        s.directOk++; s.directFails = 0;
      } catch (e) {
        // The bucket never answered the browser (no CORS rule yet): use the standard upload for the rest.
        if (e.direct && !s.directOk && s.directFails >= 3) { s.mode = 'proxy'; e.status = 503; }
        throw e;
      }
      let c;
      try {
        c = await api(`/weddings/${wid}/uploads/commit`, { method: 'POST', body: { upload: st.upload, hash: it.hash, filename: it.name, event_id: it.eventId ?? eventId, via, faces_pending: true } });
      } catch (e) { if (e.status === 404) e.status = 503; throw e; } // answer lost after saving: start again finds it
      s.bytes += it.prep.full.size + it.prep.thumb.size;
      it.id = c.id;
      if (c.duplicate) { if (!c.original && wantOriginal(it)) it.orig = 'wait'; return finish(it, 'duplicate'); }
      if (wantOriginal(it)) it.orig = 'wait';
      afterUpload(it);
      finish(it, 'done');
    }, { tries: 8, gate, onRetry: () => { it.retrying = true; emit(); } });
  }

  async function proxyUpload(it) {
    const form = new FormData(), p = it.prep;
    form.append('full', p.full, 'full.jpg'); form.append('thumb', p.thumb, 'thumb.jpg');
    form.append('faces', '[]'); form.append('faces_failed', '1'); form.append('width', p.width); form.append('height', p.height);
    form.append('filename', it.name); form.append('event_id', it.eventId ?? eventId); form.append('content_hash', it.hash);
    if (via) form.append('live', via);
    if (wantOriginal(it) && /^image\/(jpeg|png|webp|heic|heif|avif)$/.test(originalType(it.file))) form.append('original', it.file, it.name);
    const out = await api(`/weddings/${wid}/photos`, { method: 'POST', form });
    s.bytes += p.full.size + p.thumb.size + (form.has('original') ? it.file.size : 0);
    it.id = out.id;
    if (out.duplicate) return finish(it, 'duplicate');
    if (form.has('original')) it.orig = 'done';
    afterUpload(it);
    finish(it, 'done');
  }

  function afterUpload(it) {
    it.faces = 'wait';
    queueFaces([{ id: it.id, source: it.file, done: (n) => { it.faces = n < 0 ? 'failed' : 'done'; it.faceCount = Math.max(0, n); s.onFaces?.(it, n); emit(); } }]);
  }

  async function sendOriginal(it) {
    const type = originalType(it.file);
    await retry(async () => {
      const st = await api(`/photos/${it.id}/original/start`, { method: 'POST', body: { size: it.file.size, type } });
      if (st.done) return;
      await put(st.put, it.file, type);
      await api(`/photos/${it.id}/original/commit`, { method: 'POST', body: {} });
      s.bytes += it.file.size;
    }, { tries: 8, gate });
  }

  function stop(message) {
    s.stopped = message;
    for (const it of items) if (!['done', 'duplicate', 'failed', 'uploading'].includes(it.state)) finish(it, 'failed', { error: message, status: 403 });
    emit();
  }

  Object.assign(s, {
    add, stats,
    pause() { s.paused = true; emit(); },
    resume() { s.paused = false; pump(); },
    retryFailed() {
      s.stopped = '';
      for (const it of items) {
        if (it.state === 'failed' && it.status !== 400 && it.status !== 413 && it.status !== 415) { it.state = it.hash ? 'hashed' : 'queued'; it.error = ''; it.promise = new Promise((r) => { it.resolve = r; }); }
        if (it.orig === 'failed') it.orig = 'wait';
      }
      s.finished = 0; pump();
    },
    cancel() { s.stopped = 'Upload cancelled.'; for (const it of items) { if (!['done', 'duplicate', 'failed'].includes(it.state)) finish(it, 'failed', { error: 'Cancelled', status: -1 }); if (it.orig === 'wait') it.orig = 'none'; } removeEventListener('beforeunload', guard); emit(); },
    busy,
    displayBusy: () => items.some((it) => !['done', 'duplicate', 'failed'].includes(it.state)),
  });
  live.add(s);
  return s;
}

// Uploaders that keep running while you move between tabs of a project.
const sessions = new Map();
export function uploaderFor(wid, opts) {
  let up = sessions.get(wid);
  if (!up) { up = createUploader({ wid, ...opts }); sessions.set(wid, up); }
  return up;
}
export const currentUploader = (wid) => sessions.get(wid) || null;
export function interruptedUpload(wid) {
  try { const x = JSON.parse(localStorage.getItem(`pk-upload:${wid}`) || 'null'); return x && !sessions.get(wid)?.busy() ? x : null; } catch { return null; }
}
export const forgetInterrupted = (wid) => { try { localStorage.removeItem(`pk-upload:${wid}`); } catch {} };
