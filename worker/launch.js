// Launch safety: rate limits, transactional email, password recovery, recoverable deletes and backups.
// Helpers from index.js (db, s3 …) are passed in, so this file has no local imports.

// ---------- rate limits (fixed window in D1) ----------
export const clientIp = (req) => req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
// Counts one attempt for key; throws 429 once more than max happen inside windowSec.
export async function rateLimit(env, key, max, windowSec, HttpError, message = 'Too many attempts. Please wait a few minutes and try again.') {
  const now = Date.now();
  const row = await env.DB.prepare(`INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END RETURNING count, reset_at`)
    .bind(key, now + windowSec * 1000, now, now).first();
  if (row && row.count > max) {
    const mins = Math.max(1, Math.ceil((row.reset_at - now) / 60000));
    throw new HttpError(429, `${message.replace(/\.$/, '')} (about ${mins} minute${mins === 1 ? '' : 's'}).`);
  }
}
export const clearLimit = (env, key) => env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();

// ---------- email (Resend: RESEND_API_KEY and MAIL_FROM on the site's Environment) ----------
export const mailOn = (env) => !!env.RESEND_API_KEY;
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A simple branded layout that renders in Gmail, Outlook and phone mail apps.
export function emailLayout({ heading, lines = [], button, after = [] }) {
  const p = (t) => `<p style="margin:0 0 14px;font:15px/1.6 Helvetica,Arial,sans-serif;color:#3a3530">${t}</p>`;
  return `<!doctype html><html><body style="margin:0;background:#f6f1ea;padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:520px;background:#fffdf9;border-radius:14px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 24px;font:600 20px Georgia,serif;letter-spacing:.5px;color:#1f1b17">piksnic</p>
<h1 style="margin:0 0 16px;font:600 22px/1.3 Georgia,serif;color:#1f1b17">${escHtml(heading)}</h1>
${lines.map(p).join('')}
${button ? `<p style="margin:24px 0"><a href="${escHtml(button.url)}" style="display:inline-block;background:#1f1b17;color:#fffdf9;text-decoration:none;padding:13px 24px;border-radius:999px;font:600 14px Helvetica,Arial,sans-serif">${escHtml(button.label)}</a></p>
<p style="margin:0 0 14px;font:12px/1.5 Helvetica,Arial,sans-serif;color:#8a8178">Or open this link: <a href="${escHtml(button.url)}" style="color:#8a8178;word-break:break-all">${escHtml(button.url)}</a></p>` : ''}
${after.map(p).join('')}
<p style="margin:28px 0 0;font:12px/1.5 Helvetica,Arial,sans-serif;color:#a39a90">piksnic · Photo galleries, picks and guest selfie search</p>
</td></tr></table></td></tr></table></body></html>`;
}
// Sends one email. Never throws: a mail outage must not break sign-up or sharing. Returns true when accepted.
export async function sendEmail(env, { to, subject, html, text, replyTo }) {
  if (!mailOn(env) || !to) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM || 'piksnic <hello@piksnic.com>', to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (!r.ok) console.error('email failed', r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (e) { console.error('email failed', e?.message || e); return false; }
}
export const siteOrigin = (req, env) => env.SITE_URL || new URL(req.url).origin;

// ---------- recoverable deletes ----------
// Copies photos (row + face codes) into trash before their rows are deleted. Bucket files stay for 30 days.
export async function trashPhotos(env, ids) {
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90), q = part.map(() => '?').join(',');
    await env.DB.prepare(`INSERT INTO trash (kind, studio_id, wedding_id, item_id, blob_key, data)
      SELECT 'photo', w.studio_id, p.wedding_id, p.id, p.blob_key, json_object(
        'photo', json_object('id', p.id, 'wedding_id', p.wedding_id, 'event_id', p.event_id, 'filename', p.filename, 'width', p.width, 'height', p.height,
          'face_count', p.face_count, 'created_at', p.created_at, 'blob_key', p.blob_key, 'full_bytes', p.full_bytes, 'thumb_bytes', p.thumb_bytes,
          'folder_path', p.folder_path, 'original_mime', p.original_mime, 'original_bytes', p.original_bytes, 'backed_up', p.backed_up),
        'faces', (SELECT json_group_array(hex(f.descriptor)) FROM faces f WHERE f.photo_id = p.id),
        'picked', EXISTS(SELECT 1 FROM picks k WHERE k.photo_id = p.id AND k.wedding_id = p.wedding_id))
      FROM photos p JOIN weddings w ON w.id = p.wedding_id
      WHERE p.id IN (${q}) AND p.blob_key != '' AND p.blob_key NOT LIKE 'demo:%'`).bind(...part).run();
  }
}
export async function trashProject(env, wid) {
  await env.DB.prepare(`INSERT INTO trash (kind, studio_id, wedding_id, item_id, data)
    SELECT 'project', w.studio_id, w.id, w.id, json_object('wedding', json(json_object(${await rowColumns(env, 'weddings', 'w')})),
      'events', (SELECT json_group_array(json_object('id', e.id, 'name', e.name)) FROM events e WHERE e.wedding_id = w.id))
    FROM weddings w WHERE w.id = ?`).bind(wid).run();
}
const columnCache = {};
async function rowColumns(env, table, alias) {
  if (!columnCache[table]) columnCache[table] = (await env.DB.prepare(`SELECT name FROM pragma_table_info('${table}')`).all()).results.map((r) => r.name);
  return columnCache[table].map((c) => `'${c}', ${alias}.${c}`).join(', ');
}
// Puts trashed photos back into their project (when the project still exists). Returns the number restored.
export async function restorePhotos(env, studioId, wid, trashIds) {
  const q = trashIds.map(() => '?').join(',');
  const rows = (await env.DB.prepare(`SELECT id, data FROM trash WHERE kind = 'photo' AND purged_at IS NULL AND studio_id = ? AND wedding_id = ? AND id IN (${q})`)
    .bind(studioId, wid, ...trashIds).all()).results;
  let restored = 0;
  for (const t of rows) {
    const d = JSON.parse(t.data), p = d.photo;
    const event = p.event_id && (await env.DB.prepare('SELECT id FROM events WHERE id = ? AND wedding_id = ?').bind(p.event_id, wid).first());
    const faces = JSON.parse(typeof d.faces === 'string' ? d.faces : JSON.stringify(d.faces || [])) || [];
    const stmts = [
      env.DB.prepare(`INSERT OR IGNORE INTO photos (id, wedding_id, event_id, filename, width, height, face_count, created_at, blob_key, full_bytes, thumb_bytes, folder_path, original_mime, original_bytes, backed_up)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(p.id, wid, event ? p.event_id : null, p.filename, p.width, p.height, p.face_count, p.created_at, p.blob_key,
        p.full_bytes, p.thumb_bytes, p.folder_path || '', p.original_mime || 'image/jpeg', p.original_bytes || 0, p.backed_up || 0),
      ...faces.filter(Boolean).map((h) => env.DB.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (?, ?, ?)').bind(p.id, wid, hexBytes(h))),
      ...(d.picked ? [env.DB.prepare('INSERT OR IGNORE INTO picks (wedding_id, photo_id) VALUES (?, ?)').bind(wid, p.id)] : []),
      env.DB.prepare('DELETE FROM trash WHERE id = ?').bind(t.id),
    ];
    await env.DB.batch(stmts);
    restored++;
  }
  return restored;
}
const hexBytes = (h) => { const u = new Uint8Array(h.length / 2); for (let i = 0; i < u.length; i++) u[i] = parseInt(h.substr(i * 2, 2), 16); return u; };
export async function listTrash(env, studioId, wid) {
  return (await env.DB.prepare(`SELECT id, item_id AS photo_id, json_extract(data, '$.photo.filename') AS filename, deleted_at,
      date(deleted_at, '+30 days') AS purge_on FROM trash WHERE kind = 'photo' AND purged_at IS NULL AND studio_id = ? AND wedding_id = ? ORDER BY id DESC LIMIT 500`)
    .bind(studioId, wid).all()).results;
}

// ---------- background maintenance: backups and purging (runs at most every 2 minutes, a few requests each) ----------
// BACKUP_BUCKET (default piksnic-backups) uses the same storage keys as the photos bucket.
let lastRun = 0;
const KEEP_DAYS = 30;
const BACKUP_TABLES_SKIP = new Set(['photo_blobs', 'rate_limits', 'sessions', 'password_resets', 'upload_slots', 'd1_migrations', '_cf_KV', 'sqlite_sequence']);
const state = async (env, key) => (await env.DB.prepare('SELECT value FROM app_state WHERE key = ?').bind(key).first())?.value || '';
const setState = (env, key, value) => env.DB.prepare(`INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now'))
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(key, String(value)).run();

export async function maintenance(env, h, force = false) {
  if (!force && (env.MAINTENANCE === 'off' || Date.now() - lastRun < 120000)) return;
  lastRun = Date.now();
  if (!h.s3On(env)) return;
  // One worker at a time across isolates: a 5-minute lease in app_state.
  const lease = await env.DB.prepare(`INSERT INTO app_state (key, value, updated_at) VALUES ('maintenance_lease', ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    WHERE app_state.updated_at <= datetime('now', '-5 minutes')`).bind(String(Date.now())).run();
  if (!lease.meta.changes) return;
  const backupEnv = { ...env, S3_BUCKET: env.BACKUP_BUCKET || 'piksnic-backups' };
  try {
    // Housekeeping: expired logins, reset links and old rate-limit counters.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')"),
      env.DB.prepare("DELETE FROM password_resets WHERE expires_at <= datetime('now', '-1 day')"),
      env.DB.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(Date.now()),
    ]);
    await purgeTrash(env, backupEnv, h);
    await backupPhotos(env, backupEnv, h);
    await backupDatabase(env, backupEnv, h);
  } finally {
    await env.DB.prepare("UPDATE app_state SET updated_at = datetime('now', '-10 minutes') WHERE key = 'maintenance_lease'").run();
  }
}
const fileKeys = (k) => [`${k}-full.jpg`, `${k}-thumb.jpg`, `${k}-orig`];
async function purgeTrash(env, backupEnv, h) {
  const { results } = await env.DB.prepare(`SELECT id, blob_key FROM trash WHERE purged_at IS NULL AND deleted_at <= datetime('now', '-${KEEP_DAYS} days') LIMIT 200`).all();
  if (!results.length) return;
  const keys = results.filter((r) => r.blob_key && !r.blob_key.startsWith('demo:')).flatMap((r) => fileKeys(r.blob_key));
  if (keys.length) { await h.s3Delete(env, keys); await h.s3Delete(backupEnv, keys).catch(() => {}); }
  const q = results.map(() => '?').join(',');
  await env.DB.prepare(`UPDATE trash SET purged_at = datetime('now'), data = json_object('purged', 1) WHERE id IN (${q})`).bind(...results.map((r) => r.id)).run();
}
// Server-side copies (no download) of new photos into the backup bucket, 8 photos per run.
async function backupPhotos(env, backupEnv, h) {
  const { results } = await env.DB.prepare("SELECT id, blob_key, original_bytes FROM photos WHERE backed_up = 0 AND blob_key != '' AND blob_key NOT LIKE 'demo:%' ORDER BY id LIMIT 8").all();
  for (const p of results) {
    const keys = [`${p.blob_key}-full.jpg`, `${p.blob_key}-thumb.jpg`, ...(p.original_bytes ? [`${p.blob_key}-orig`] : [])];
    let ok = true;
    for (const k of keys) {
      const r = await h.s3(backupEnv, 'PUT', k, { headers: { 'x-amz-copy-source': `/${env.S3_BUCKET}/${k.split('/').map(encodeURIComponent).join('/')}` } });
      if (!r.ok && r.status !== 404) { ok = false; console.error('backup copy failed', r.status, (await r.text()).slice(0, 160)); break; }
    }
    if (!ok) return;
    await env.DB.prepare('UPDATE photos SET backed_up = 1 WHERE id = ?').bind(p.id).run();
  }
}
// Once a day, one table per run: db/<date>/<table>.json.gz with every row. Keeps 30 days of copies.
async function backupDatabase(env, backupEnv, h) {
  const day = new Date().toISOString().slice(0, 10);
  let progress = {}; try { progress = JSON.parse(await state(env, 'db_backup') || '{}'); } catch {}
  if (progress.day !== day) progress = { day, done: [] };
  const tables = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()).results.map((r) => r.name)
    .filter((n) => !BACKUP_TABLES_SKIP.has(n) && !n.startsWith('sqlite_') && !n.startsWith('_cf'));
  const table = tables.find((t) => !progress.done.includes(t));
  if (!table) {
    if (!progress.cleaned) {
      const old = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
      await h.s3Delete(backupEnv, tables.map((t) => `db/${old}/${t}.json.gz`)).catch(() => {});
      progress.cleaned = true; await setState(env, 'db_backup', JSON.stringify(progress));
      await setState(env, 'db_backup_last_complete', day);
    }
    return;
  }
  const rows = [];
  for (let offset = 0; offset < 200000; offset += 2000) {
    const page = (await env.DB.prepare(`SELECT * FROM "${table}" LIMIT 2000 OFFSET ${offset}`).all()).results;
    for (const r of page) for (const k in r) if (r[k] instanceof ArrayBuffer || ArrayBuffer.isView(r[k]) || Array.isArray(r[k])) r[k] = { hex: [...new Uint8Array(r[k] instanceof ArrayBuffer ? r[k] : Array.isArray(r[k]) ? Uint8Array.from(r[k]).buffer : r[k].buffer)].map((b) => b.toString(16).padStart(2, '0')).join('') };
    rows.push(...page);
    if (page.length < 2000) break;
  }
  const gz = await new Response(new Blob([JSON.stringify({ table, day, rows })]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  const r = await h.s3(backupEnv, 'PUT', `db/${day}/${table}.json.gz`, { body: gz, headers: { 'content-type': 'application/gzip' } });
  if (!r.ok) { console.error('db backup failed', table, r.status); return; }
  progress.done.push(table);
  await setState(env, 'db_backup', JSON.stringify(progress));
}
export async function backupStatus(env) {
  const [last, photos, trash] = await Promise.all([
    state(env, 'db_backup_last_complete'),
    env.DB.prepare("SELECT SUM(backed_up = 1) AS done, COUNT(*) AS total FROM photos WHERE blob_key != '' AND blob_key NOT LIKE 'demo:%'").first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM trash WHERE purged_at IS NULL').first(),
  ]);
  return { database_last_full_copy: last || null, photos_backed_up: photos.done || 0, photos_total: photos.total || 0, in_trash: trash.n };
}
