// Live Camera Upload.
// - Photographers make camera logins per project (optionally per section) in the project's Live tab.
// - The camera relay (relay/server.js, a small FTP/FTPS server on any always-on machine) receives photos from
//   cameras and forwards each one here with that camera's login (HTTP Basic). The relay keeps no secret of its
//   own: every request is checked against live_sources, so turning a login off stops it at once.
// - Desktop folder sync runs in the photographer's browser and uses the normal photo upload with live=folder.
// Photos go through the same uploadPhoto/savePhoto path as every other upload (plan limits, bucket, faces).

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i: easy to type on a camera
const randomCode = (n) => {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
};
const enc = new TextEncoder();
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(s))))));
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function liveConfig(env) {
  const host = String(env.LIVE_FTP_HOST || '').trim();
  return {
    host,
    port: parseInt(env.LIVE_FTP_PORT || '21', 10) || 21,
    ftps: host ? env.LIVE_FTPS !== '0' : false,
    ready: !!host,
  };
}

const sourceJson = (s) => ({
  id: s.id, label: s.label, event_id: s.event_id, username: s.username, password: s.secret, active: !!s.active,
  uploads: s.uploads, duplicates: s.duplicates, failures: s.failures, last_seen_at: s.last_seen_at, created_at: s.created_at,
});

// Records one live file in the log (and the camera login's counters).
export async function liveLog(env, { weddingId, sourceId = null, via, filename = '', status, photoId = null, faces = 0, message = '' }) {
  const col = { uploaded: 'uploads', duplicate: 'duplicates', failed: 'failures' }[status];
  await env.DB.batch([
    env.DB.prepare('INSERT INTO live_uploads (wedding_id, source_id, via, filename, status, photo_id, faces, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(weddingId, sourceId, via, String(filename).slice(0, 255), status, photoId, faces, String(message).slice(0, 300), Date.now()),
    ...(sourceId && col ? [env.DB.prepare(`UPDATE live_sources SET ${col} = ${col} + 1, last_seen_at = ? WHERE id = ?`).bind(Date.now(), sourceId)] : []),
  ]);
}

// The camera login from the relay's HTTP Basic header. Wrong or turned-off logins are rate limited per username.
async function cameraSource(req, env, h) {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/.exec(req.headers.get('authorization') || '');
  let user = '', pass = '';
  if (m) { try { [user, pass] = atob(m[1]).split(/:(.*)/s); } catch { /* bad header */ } }
  user = String(user || '').toLowerCase().slice(0, 40);
  h.need(user && pass, 401, 'Camera login needed');
  const s = await env.DB.prepare(`SELECT s.*, w.studio_id AS owner FROM live_sources s JOIN weddings w ON w.id = s.wedding_id
    WHERE s.username = ?`).bind(user).first();
  const ok = s && s.owner === s.studio_id && (await sameSecret(pass, s.secret));
  if (!ok || !s.active) {
    await h.rateLimit(env, 'live-login:' + user, 20, 900, h.HttpError, 'Too many wrong camera logins. Wait 15 minutes.');
    throw new h.HttpError(401, ok ? 'This camera login is turned off.' : 'Wrong camera username or password.');
  }
  return s;
}

async function ownSource(env, user, id, h) {
  h.requirePhotographer(user);
  const s = await env.DB.prepare('SELECT s.* FROM live_sources s JOIN weddings w ON w.id = s.wedding_id WHERE s.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  h.need(s, 404, 'Camera login not found');
  return s;
}
async function sectionOk(env, wid, eventId) {
  if (!eventId) return null;
  const e = await env.DB.prepare('SELECT id FROM events WHERE id = ? AND wedding_id = ?').bind(eventId, wid).first();
  return e ? e.id : null;
}

export async function liveRoute(req, env, user, p, h) {
  const m = req.method;
  let r;
  // Public: whether direct camera upload (the FTP relay) is switched on, for the /live-upload page.
  if (p === '/live/config' && m === 'GET') return h.json({ ready: liveConfig(env).ready });

  // ----- camera relay (no cookies, HTTP Basic with the camera login) -----
  if (p.startsWith('/live/relay/')) {
    h.need(m === 'POST', 405, 'Method not allowed');
    const s = await cameraSource(req, env, h);
    await h.needFeature(env, s.studio_id, 'live');
    const w = await env.DB.prepare('SELECT * FROM weddings WHERE id = ?').bind(s.wedding_id).first();
    h.need(w, 404, 'Project not found');
    if (p === '/live/relay/login') {
      await env.DB.prepare('UPDATE live_sources SET last_seen_at = ? WHERE id = ?').bind(Date.now(), s.id).run();
      return h.json({ ok: true, project: w.couple, source: s.label });
    }
    if (p === '/live/relay/check') {
      const b = await h.body(req);
      const hash = /^[a-f0-9]{64}$/.test(String(b.hash || '')) ? b.hash : '';
      h.need(hash, 400, 'Missing file hash');
      const dup = await env.DB.prepare('SELECT id FROM photos WHERE wedding_id = ? AND content_hash = ?').bind(w.id, hash).first();
      if (dup) await liveLog(env, { weddingId: w.id, sourceId: s.id, via: 'ftp', filename: h.str(b.filename, 255), status: 'duplicate', photoId: dup.id });
      return h.json({ duplicate: !!dup, id: dup?.id || null });
    }
    if (p === '/live/relay/failed') {
      const b = await h.body(req);
      const status = b.skipped ? 'skipped' : 'failed';
      await liveLog(env, { weddingId: w.id, sourceId: s.id, via: 'ftp', filename: h.str(b.filename, 255), status, message: h.str(b.message, 300) });
      return h.json({ ok: true });
    }
    if (p === '/live/relay/upload') {
      // Same checks, limits and storage as a browser upload; the relay sends the same form fields.
      return h.uploadPhoto(req, env, null, w.id, false, { w, eventId: s.event_id, via: 'ftp', sourceId: s.id });
    }
    return null;
  }

  // ----- photographer -----
  if ((r = p.match(/^\/weddings\/(\d+)\/live$/)) && m === 'GET') {
    const w = await h.ownWedding(env, user, +r[1]);
    let allowed = true, lockMessage = '';
    try { await h.needFeature(env, w.studio_id, 'live'); } catch (e) { allowed = false; lockMessage = e.message; }
    const [sources, recent, pending, totals] = await Promise.all([
      env.DB.prepare('SELECT * FROM live_sources WHERE wedding_id = ? ORDER BY id').bind(w.id).all(),
      env.DB.prepare(`SELECT l.id, l.source_id, l.via, l.filename, l.status, l.photo_id, l.faces, l.message, l.created_at, s.label AS source
        FROM live_uploads l LEFT JOIN live_sources s ON s.id = l.source_id WHERE l.wedding_id = ? ORDER BY l.id DESC LIMIT 40`).bind(w.id).all(),
      env.DB.prepare('SELECT id FROM photos WHERE wedding_id = ? AND faces_pending = 1 ORDER BY id LIMIT 200').bind(w.id).all(),
      env.DB.prepare(`SELECT COUNT(*) AS files, SUM(status = 'uploaded') AS uploaded, SUM(status = 'duplicate') AS duplicates,
        SUM(status IN ('failed','skipped')) AS failed, SUM(faces) AS faces FROM live_uploads WHERE wedding_id = ?`).bind(w.id).first(),
    ]);
    return h.json({
      config: liveConfig(env), allowed, lockMessage,
      sources: sources.results.map(sourceJson), recent: recent.results,
      pending: pending.results.map((x) => x.id),
      totals: { files: totals?.files || 0, uploaded: totals?.uploaded || 0, duplicates: totals?.duplicates || 0, failed: totals?.failed || 0, faces: totals?.faces || 0 },
    });
  }
  if ((r = p.match(/^\/weddings\/(\d+)\/live\/sources$/)) && m === 'POST') {
    const w = await h.ownWedding(env, user, +r[1]);
    await h.needFeature(env, w.studio_id, 'live');
    const b = await h.body(req);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM live_sources WHERE wedding_id = ?').bind(w.id).first();
    h.need(n.n < 20, 400, 'A project can have up to 20 camera logins.');
    const eventId = await sectionOk(env, w.id, h.int(b.event_id));
    const label = h.str(b.label, 60) || `Camera ${n.n + 1}`;
    for (let i = 0; i < 5; i++) {
      try {
        const s = await env.DB.prepare('INSERT INTO live_sources (studio_id, wedding_id, event_id, label, username, secret) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
          .bind(w.studio_id, w.id, eventId, label, 'pk' + randomCode(8), randomCode(12)).first();
        return h.json(sourceJson(s), 201);
      } catch (e) { if (!/UNIQUE/i.test(String(e.message))) throw e; }
    }
    throw new h.HttpError(500, 'Could not make a camera login. Please try again.');
  }
  if ((r = p.match(/^\/live\/sources\/(\d+)$/))) {
    const s = await ownSource(env, user, +r[1], h);
    if (m === 'DELETE') {
      await env.DB.prepare('DELETE FROM live_sources WHERE id = ?').bind(s.id).run();
      return h.json({ ok: true });
    }
    if (m === 'PATCH') {
      const b = await h.body(req);
      if (b.active === true || b.active === 1 || b.regenerate) await h.needFeature(env, s.studio_id, 'live');
      const next = {
        label: 'label' in b ? (h.str(b.label, 60) || s.label) : s.label,
        event_id: 'event_id' in b ? await sectionOk(env, s.wedding_id, h.int(b.event_id)) : s.event_id,
        active: 'active' in b ? (b.active ? 1 : 0) : s.active,
        secret: b.regenerate ? randomCode(12) : s.secret,
      };
      const row = await env.DB.prepare('UPDATE live_sources SET label = ?, event_id = ?, active = ?, secret = ? WHERE id = ? RETURNING *')
        .bind(next.label, next.event_id, next.active, next.secret, s.id).first();
      return h.json(sourceJson(row));
    }
  }
  return null;
}
