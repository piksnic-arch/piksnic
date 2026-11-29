import { detectMedia, importPath } from '../src/app/import-types.js';
export const MAX_VIDEO = 32 * 1024 ** 2;
// A video takes one stored slot per 2 MB (at least one), matching the 2 GB of space per 1,000 slots in quotaBytes.
export const VIDEO_UNIT = 2 * 1024 ** 2;
export const videoUnits = (bytes) => Math.max(1, Math.ceil(bytes / VIDEO_UNIT));
export const videoTitle = (s) => String(s || '').trim().slice(0, 120);
// Both photo and video reservations use the same byte pool and stored-item count.
export const projectBytes = `(SELECT COALESCE(SUM(CASE WHEN p.full_bytes + p.thumb_bytes > 0 THEN p.full_bytes + p.thumb_bytes ELSE COALESCE((SELECT SUM(LENGTH(b.data)) FROM photo_blobs b WHERE b.photo_id = p.id),0) END),0) FROM photos p WHERE p.wedding_id = w.id AND p.blob_key NOT LIKE 'demo:%') + (SELECT COALESCE(SUM(bytes),0) FROM gallery_videos WHERE wedding_id = w.id)`;
export const mediaBytes = `(SELECT COALESCE(SUM(${projectBytes}),0) FROM weddings w WHERE w.studio_id = studios.id AND w.cloud_pack = '')`;
export const quotaBytes = (u) => Math.max(u.storage_gb, Math.ceil(u.stored / 500)) * 1024 ** 3;
export const videosFor = async (env, wid) => (await env.DB.prepare('SELECT id, title, event_id, mime, bytes, folder_path, filename FROM gallery_videos WHERE wedding_id = ? ORDER BY id DESC').bind(wid).all()).results;
const disposition = (title, mime, filename) => `attachment; filename="video.${mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4'}"; filename*=UTF-8''${encodeURIComponent((filename || title + '.' + (mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4')).toWellFormed()).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`;
function mediaType(buf, extension) {
  const media = detectMedia(new Uint8Array(buf, 0, Math.min(buf.byteLength, 4096)));
  return media?.kind === 'video' && media.ext === extension ? media.mime : '';
}
export async function videoRoute(req, env, user, url, path, h) {
  const project = path.match(/^\/weddings\/(\d+)\/videos$/);
  const file = path.match(/^\/videos\/(\d+)$/);
  if (!project && !file) return null;
  const { need, json, ownWedding, accessFor, eventOk, packageInfo, body, s3On, s3, reserve, release, randomHex } = h;
  const remove = async key => {
    const r = await s3(env, 'DELETE', key);
    need(r.ok || r.status === 404, 502, 'Could not remove the video from storage. Try again.');
  };
  const section = async (value, wid) => {
    if (!value) return null;
    const event = await env.DB.prepare('SELECT id FROM events WHERE id = ? AND wedding_id = ?').bind(Number(value) || 0, wid).first();
    need(event, 400, 'Choose a section in this project.'); return event.id;
  };
  if (project) {
    const wid = +project[1], w = await ownWedding(env, user, wid);
    if (req.method === 'GET') return json({ videos: await videosFor(env, wid), enabled: s3On(env), max_bytes: MAX_VIDEO });
    need(req.method === 'POST', 405, 'Method not allowed');
    need(s3On(env), 503, 'Video uploads need private cloud storage configured for this site.');
    const pack = await packageInfo(env, wid);
    need(!pack || pack.active, 403, 'Confirm the one-time package payment before uploading.');
    // Raw body, bounded before materializing, avoids multipart duplication of large files.
    const length = Number(req.headers.get('content-length'));
    need(!length || length <= MAX_VIDEO, 413, 'Videos must be 32 MB or smaller.');
    const title = videoTitle(url.searchParams.get('title'));
    need(title, 400, 'Enter a video title.');
    let eventId = await section(url.searchParams.get('event_id'), wid);
    const folder = url.searchParams.get('folder_path') || '', filename = url.searchParams.get('filename') || '';
    if (folder || filename) {
      try { importPath((folder ? folder + '/' : '') + filename); } catch(e) { need(false,400,e.message); }
    }
    need(req.body, 400, 'Choose a video file.');
    const reader = req.body.getReader(), chunks = []; let size = 0;
    for (;;) {
      const r = await reader.read(); if (r.done) break;
      size += r.value.byteLength;
      if (size > MAX_VIDEO) { await reader.cancel(); need(false, 413, 'Videos must be 32 MB or smaller.'); }
      chunks.push(r.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    chunks.length = 0;
    const mime = mediaType(bytes.buffer, url.searchParams.get('format'));
    need(mime, 400, 'Choose a valid MP4, WebM or MOV video.');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), n => n.toString(16).padStart(2,'0')).join('');
    if (filename) {
      const duplicate = await env.DB.prepare('SELECT id FROM gallery_videos WHERE wedding_id = ? AND folder_path = ? AND filename = ? AND content_hash = ?').bind(wid,folder,filename,hash).first();
      if (duplicate) return json({id:duplicate.id,duplicate:true});
    }
    if (folder) {
      let event = await env.DB.prepare('SELECT id FROM events WHERE wedding_id = ? AND name = ?').bind(wid,folder).first();
      if (!event) event = await env.DB.prepare('INSERT INTO events (wedding_id,name) VALUES (?,?) RETURNING id').bind(wid,folder).first();
      eventId = event.id;
    }
    const hold = await reserve(env, w.studio_id, size, videoUnits(size));
    const key = `videos/${w.studio_id}/${wid}/${randomHex(16)}`;
    let saved = false, attempted = false;
    try {
      attempted = true;
      const result = await s3(env, 'PUT', key, { body: bytes, headers: { 'content-type': mime } });
      need(result.ok, 502, 'The video could not be saved. Try again.');
      const item = await env.DB.prepare(`INSERT INTO gallery_videos (wedding_id,event_id,title,mime,bytes,blob_key,folder_path,filename,content_hash)
        SELECT w.id, ?, ?, ?, ?, ?, ?, ?, ? FROM weddings w WHERE w.id = ?
        AND EXISTS (SELECT 1 FROM upload_slots WHERE token = ? AND expires_at > ?)
        AND (? IS NULL OR EXISTS (SELECT 1 FROM events WHERE id = ? AND wedding_id = w.id))
        AND NOT EXISTS (SELECT 1 FROM event_packages ep WHERE ep.wedding_id = w.id AND ep.expires_at <= ?) RETURNING id`)
        .bind(eventId, title, mime, size, key, folder, filename, hash, wid, hold.slot, Date.now(), eventId, eventId, new Date().toISOString()).first();
      need(item, 409, 'The project or its storage changed. Try uploading again.');
      saved = true;
      return json(item, 201);
    } finally {
      try { if (!saved && attempted) await remove(key).catch(() => console.error('Video upload cleanup failed')); }
      finally { await release(env, hold, saved); }
    }
  }
  need(user, 401, 'Please log in');
  const id = +file[1];
  const v = await env.DB.prepare('SELECT v.*, w.studio_id, w.gallery_on, w.gallery_download FROM gallery_videos v JOIN weddings w ON w.id = v.wedding_id WHERE v.id = ?').bind(id).first();
  need(v, 404, 'Video not found');
  const a = await accessFor(env, user, { id: v.wedding_id, studio_id: v.studio_id });
  need(a, 403, 'Not allowed');
  if (req.method === 'PATCH' || req.method === 'DELETE') {
    need(a.owner, 403, 'Only the photographer can change this video.');
    if (req.method === 'DELETE') {
      need(s3On(env), 503, 'Cloud storage is not connected.');
      await remove(v.blob_key);
      await env.DB.prepare('DELETE FROM gallery_videos WHERE id = ?').bind(id).run();
    } else {
      const b = await body(req), title = videoTitle(b.title);
      need(title, 400, 'Enter a video title.');
      const eventId = await section(b.event_id, v.wedding_id);
      await env.DB.prepare('UPDATE gallery_videos SET title = ?, event_id = ? WHERE id = ?').bind(title, eventId, id).run();
    }
    return json({ ok: true });
  }
  need(req.method === 'GET' || req.method === 'HEAD', 405, 'Method not allowed');
  need(a.owner || (v.gallery_on && a.view && eventOk(a, v.event_id)), 403, 'Not allowed');
  const download = url.searchParams.has('download');
  need(!download || a.owner || (v.gallery_download && a.download && eventOk(a, v.event_id, 'download')), 403, 'Downloads are turned off for this video.');
  need(s3On(env), 503, 'Cloud storage is not connected.');
  const range = req.headers.get('range');
  const headers = new Headers({ 'content-type': v.mime, 'accept-ranges': 'bytes', 'cache-control': 'private, no-store', vary: 'Cookie', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
  if (download) headers.set('content-disposition', disposition(v.title, v.mime, v.filename));
  const invalidRange = () => new Response(null, { status: 416, headers: { 'content-range': `bytes */${v.bytes}`, 'cache-control': 'no-store' } });
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return invalidRange();
  const r = await s3(env, req.method, v.blob_key, { headers: range ? { range } : {} });
  if (r.status === 416) return invalidRange();
  need(r.ok, r.status === 404 ? 404 : 502, 'Could not load this video.');
  for (const key of ['content-length', 'content-range']) if (r.headers.has(key)) headers.set(key, r.headers.get(key));
  return new Response(req.method === 'HEAD' ? null : r.body, { status: r.status, headers });
}
