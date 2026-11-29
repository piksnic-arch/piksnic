// High-speed photo uploads (Photos tab, desktop folder sync).
// The browser prepares each photo itself (a 4K display JPEG and a small preview, in Web Workers), then:
//   1. POST /weddings/:id/uploads/check   { hashes }  → which files this project already has (duplicates / resume)
//   2. POST /weddings/:id/uploads/start   { hash }    → presigned PUT addresses for the display copy and preview
//   3. PUT both files straight into the bucket (Cloudflare R2 or any S3-compatible store), many photos in parallel
//   4. POST /weddings/:id/uploads/commit  { upload }  → files are checked, plan limits applied, the photo row saved
//   5. POST /photos/:id/original/start + PUT + /original/commit → the untouched original, sent after the display copies
// Faces are found in the browser after upload (faces_pending until then) and saved with POST /photos/:id/faces.
// Without a bucket (or when the bucket refuses the browser) the browser falls back to POST /weddings/:id/photos.
// The bucket needs a CORS rule allowing PUT with a Content-Type header from the site's origin.

import { detectMedia } from '../src/app/import-types.js';

const FULL_MAX = 12 * 1024 * 1024;   // 4K display copy
const THUMB_MAX = 400_000;
const ORIGINAL_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif', 'image/tiff'];
const HASH = /^[a-f0-9]{64}$/;
const LEFTOVER_MS = 6 * 3600_000;

export async function fastUploadRoute(req, env, user, p, d) {
  const m = req.method;
  let r;
  if ((r = p.match(/^\/weddings\/(\d+)\/uploads\/(check|start|commit)$/)) && m === 'POST') {
    const w = await d.ownWedding(env, user, +r[1]);
    d.requirePhotographer(user);
    const b = await d.body(req);
    if (r[2] === 'check') return check(env, w, b, d);
    d.need(d.s3On(env), 409, 'Direct upload is not available. Use the standard upload.');
    if (b.via === 'folder') await d.needFeature(env, w.studio_id, 'live');
    return r[2] === 'start' ? start(env, w, b, d) : commit(env, w, b, d);
  }
  if ((r = p.match(/^\/photos\/(\d+)\/original\/(start|commit)$/)) && m === 'POST') {
    d.requirePhotographer(user);
    const ph = await env.DB.prepare('SELECT p.id, p.blob_key, p.original_bytes FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE p.id = ? AND w.studio_id = ?')
      .bind(+r[1], user.studio_id).first();
    d.need(ph, 404, 'Photo not found');
    d.need(d.s3On(env) && ph.blob_key && !ph.blob_key.startsWith('demo:'), 409, 'This photo is not stored in the cloud bucket.');
    const b = await d.body(req);
    return r[2] === 'start' ? originalStart(env, ph, b, d) : originalCommit(env, ph, d);
  }
  return null;
}

// Which of these files (SHA-256 of the original) the project already has, and whether each one's original is stored.
async function check(env, w, b, d) {
  const hashes = [...new Set((Array.isArray(b.hashes) ? b.hashes : []).filter((h) => HASH.test(String(h))))];
  d.need(hashes.length <= 1000, 400, 'Check at most 1,000 photos at a time');
  const existing = [];
  for (let i = 0; i < hashes.length; i += 90) {
    const part = hashes.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT id, content_hash, original_bytes FROM photos WHERE wedding_id = ? AND content_hash IN (${part.map(() => '?').join(',')})`)
      .bind(w.id, ...part).all();
    for (const x of results) existing.push({ hash: x.content_hash, id: x.id, original: x.original_bytes > 0 });
  }
  return d.json({ direct: d.s3On(env), existing });
}

async function limitsOk(env, w, d) {
  const pack = await d.packageInfo(env, w.id);
  if (pack) {
    d.need(pack.active, 403, 'Confirm the one-time package payment before uploading.');
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE wedding_id = ?').bind(w.id).first();
    d.need(count.n < pack.photo_limit, 403, 'This event has reached its package photo allowance.');
  }
  if (!w.cloud_pack) {
    const u = await d.uploadsOf(env, w.studio_id);
    d.need(u.uploadsLeft > 0, 403, u.lifetime ? 'You have used all your free photo uploads. Upgrade to upload more.' : 'You have used all photo uploads for this billing period. Upgrade to upload more now.');
    d.need(u.storedLeft > 0, 403, 'Your storage is full. Delete some photos or upgrade to upload more.');
  }
}

// Files of uploads that were started but never confirmed (closed tab, failed check) are removed after 6 hours.
async function sweepLeftovers(env, studioId, d) {
  const { results } = await env.DB.prepare('SELECT token, blob_key FROM direct_uploads WHERE studio_id = ? AND created_at < ? LIMIT 100')
    .bind(studioId, Date.now() - LEFTOVER_MS).all();
  if (!results.length) return;
  const keys = [];
  for (const x of results) {
    const used = await env.DB.prepare('SELECT 1 FROM photos WHERE blob_key = ?').bind(x.blob_key).first();
    if (!used) keys.push(`${x.blob_key}-full.jpg`, `${x.blob_key}-thumb.jpg`, `${x.blob_key}-orig`);
  }
  if (keys.length) await d.s3Delete(env, keys);
  await env.DB.batch(results.map((x) => env.DB.prepare('DELETE FROM direct_uploads WHERE token = ?').bind(x.token)));
}

async function start(env, w, b, d) {
  const hash = HASH.test(String(b.hash || '')) ? String(b.hash) : '';
  if (hash) {
    const dup = await env.DB.prepare('SELECT id, original_bytes FROM photos WHERE wedding_id = ? AND content_hash = ?').bind(w.id, hash).first();
    if (dup) return d.json({ duplicate: true, id: dup.id, original: dup.original_bytes > 0 });
  }
  await limitsOk(env, w, d);
  await sweepLeftovers(env, w.studio_id, d).catch((e) => console.error('upload sweep', e));
  const token = d.randomHex(16), key = `photos/${w.studio_id}/${w.id}/${d.randomHex(12)}`;
  await env.DB.prepare('INSERT INTO direct_uploads (token, studio_id, wedding_id, blob_key, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(token, w.studio_id, w.id, key, Date.now()).run();
  const [full, thumb] = await Promise.all([
    d.s3Presign(env, 'PUT', `${key}-full.jpg`, { type: 'image/jpeg' }),
    d.s3Presign(env, 'PUT', `${key}-thumb.jpg`, { type: 'image/jpeg' }),
  ]);
  return d.json({ upload: token, put: { full, thumb } });
}

// Reads one bucket object; null when it is missing or larger than max.
async function readObject(env, key, max, d) {
  const r = await d.s3(env, 'GET', key);
  if (!r.ok) { await r.body?.cancel(); return null; }
  if (Number(r.headers.get('content-length') || 0) > max) { await r.body?.cancel(); return null; }
  const buf = await r.arrayBuffer();
  return buf.byteLength > max ? null : buf;
}

async function commit(env, w, b, d) {
  const up = await env.DB.prepare('SELECT token, blob_key FROM direct_uploads WHERE token = ? AND studio_id = ? AND wedding_id = ?')
    .bind(String(b.upload || ''), w.studio_id, w.id).first();
  d.need(up, 404, 'This upload has expired. Please upload the photo again.');
  const key = up.blob_key, files = [`${key}-full.jpg`, `${key}-thumb.jpg`, `${key}-orig`];
  const drop = async () => {
    await env.DB.prepare('DELETE FROM direct_uploads WHERE token = ?').bind(up.token).run();
    await d.s3Delete(env, files).catch((e) => console.error('upload cleanup', e));
  };
  const via = b.via === 'folder' ? 'folder' : '';
  const hash = HASH.test(String(b.hash || '')) ? String(b.hash) : '';
  const filename = d.str(b.filename, 255);
  // Same file finished meanwhile (two tabs, a retry after a lost answer): keep the first.
  if (hash) {
    const dup = await env.DB.prepare('SELECT id, original_bytes FROM photos WHERE wedding_id = ? AND content_hash = ?').bind(w.id, hash).first();
    if (dup) {
      if (dup.id && (await env.DB.prepare('SELECT 1 FROM photos WHERE id = ? AND blob_key = ?').bind(dup.id, key).first())) {
        await env.DB.prepare('DELETE FROM direct_uploads WHERE token = ?').bind(up.token).run();
      } else await drop();
      if (via) await d.liveLog(env, { weddingId: w.id, via, filename, status: 'duplicate', photoId: dup.id }).catch(() => {});
      return d.json({ id: dup.id, duplicate: true, original: dup.original_bytes > 0 });
    }
  }
  const [full, thumb] = await Promise.all([readObject(env, files[0], FULL_MAX, d), readObject(env, files[1], THUMB_MAX, d)]);
  if (!full || !thumb) { await drop(); throw new d.HttpError(400, 'The photo did not arrive complete. Please upload it again.'); }
  let dims;
  try { dims = d.jpegDimensions(full); d.jpegDimensions(thumb); } catch (e) { await drop(); throw e; }
  await limitsOk(env, w, d);
  const form = new FormData();
  form.set('_stored_key', key);
  form.set('event_id', String(d.int(b.event_id) || ''));
  form.set('filename', filename);
  form.set('width', String(dims.width)); form.set('height', String(dims.height));
  form.set('faces', JSON.stringify(Array.isArray(b.faces) ? b.faces.slice(0, 60) : []));
  form.set('_original_mime', 'image/jpeg');
  if (hash) form.set('_content_hash', hash);
  if (b.faces_pending) form.set('_faces_pending', '1');
  const sizes = { full: { byteLength: full.byteLength }, thumb: { byteLength: thumb.byteLength } };
  const hold = w.cloud_pack ? await d.cloudHold(env, w.studio_id) : await d.reserveMedia(env, w.studio_id, full.byteLength + thumb.byteLength);
  let saved = false, out;
  try {
    // savePhoto removes the bucket files itself if the photo cannot be saved.
    const res = await d.savePhoto(env, w, w.id, form, sizes.full, sizes.thumb, hold.slot, hold.stored);
    out = await res.json();
    saved = true;
  } finally {
    await d.releaseMedia(env, hold, saved);
    await env.DB.prepare('DELETE FROM direct_uploads WHERE token = ?').bind(up.token).run();
  }
  if (via) await d.liveLog(env, { weddingId: w.id, via, filename, status: 'uploaded', photoId: out.id, faces: out.faces }).catch((e) => console.error('live log', e));
  return d.json({ id: out.id, faces: out.faces, width: dims.width, height: dims.height }, 201);
}

async function originalStart(env, ph, b, d) {
  if (ph.original_bytes) return d.json({ done: true });
  const size = Number(b.size), type = String(b.type || '').toLowerCase();
  d.need(Number.isFinite(size) && size > 0 && size <= d.ORIGINAL_MAX, 413, 'The original file is larger than 35 MB.');
  d.need(ORIGINAL_TYPES.includes(type), 415, 'This original file type is not kept.');
  return d.json({ put: await d.s3Presign(env, 'PUT', `${ph.blob_key}-orig`, { type }) });
}

async function originalCommit(env, ph, d) {
  if (ph.original_bytes) return d.json({ ok: true, bytes: ph.original_bytes });
  const key = `${ph.blob_key}-orig`;
  const head = await d.s3(env, 'HEAD', key);
  d.need(head.ok, 404, 'The original did not arrive. Please try again.');
  const size = Number(head.headers.get('content-length') || 0);
  const start = await d.s3(env, 'GET', key, { headers: { range: 'bytes=0-4095' } });
  const kind = start.ok ? detectMedia(new Uint8Array(await start.arrayBuffer())) : null;
  if (!(size > 0 && size <= d.ORIGINAL_MAX && kind?.kind === 'photo')) {
    await d.s3Delete(env, [key]).catch(() => {});
    throw new d.HttpError(400, 'The original file could not be kept.');
  }
  await env.DB.prepare('UPDATE photos SET original_bytes = ? WHERE id = ?').bind(size, ph.id).run();
  return d.json({ ok: true, bytes: size });
}
