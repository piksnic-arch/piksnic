// piksnic camera relay: cameras upload over FTP or FTPS (Wi-Fi, Ethernet or a phone hotspot); every photo is
// forwarded to piksnic with that camera's own login, deduplicated, face-scanned and retried until it is stored.
// Runs on any small always-on machine (see relay/README.md). It keeps no piksnic secret: the camera login is
// checked by piksnic on every request, so turning a login off in the dashboard stops it immediately.
import FtpSrv from 'ftp-srv';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, readdir, stat, readFile, writeFile, unlink, rename, chmod } from 'node:fs/promises';
import { join, relative, extname, basename, dirname, resolve } from 'node:path';
import { preparePhoto, loadFaces } from './photo.js';

const env = process.env;
const CFG = {
  api: (env.PIKSNIC_URL || 'https://www.piksnic.com').replace(/\/+$/, ''),
  port: +(env.FTP_PORT || 21),
  host: env.FTP_BIND || '0.0.0.0',
  pasvUrl: env.PASV_URL || '127.0.0.1',
  pasvMin: +(env.PASV_MIN || 30000),
  pasvMax: +(env.PASV_MAX || 30100),
  implicitPort: +(env.FTPS_IMPLICIT_PORT || 0),
  spool: resolve(env.SPOOL_DIR || './spool'),
  concurrency: Math.max(1, +(env.CONCURRENCY || 2)),
  maxFile: +(env.MAX_FILE_MB || 80) * 1024 * 1024,
  healthPort: +(env.HEALTH_PORT || 0),
  requireTls: env.REQUIRE_TLS === '1',
};
const tls = env.TLS_CERT && env.TLS_KEY ? { cert: readFileSync(env.TLS_CERT), key: readFileSync(env.TLS_KEY) } : false;
const PHOTO = new Set(['.jpg', '.jpeg']);
const ORIGINAL_MAX = 35 * 1024 * 1024;
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- camera logins (kept on disk so queued photos still go out after a restart) ----------
const credsFile = join(CFG.spool, '.logins.json');
let creds = {};
async function saveCreds() { await writeFile(credsFile, JSON.stringify(creds)); await chmod(credsFile, 0o600); }
const auth = (u) => 'Basic ' + Buffer.from(`${u}:${creds[u]}`).toString('base64');
async function call(user, path, init = {}) {
  return fetch(CFG.api + '/api/live/relay/' + path, { method: 'POST', ...init, headers: { authorization: auth(user), 'user-agent': 'piksnic-relay/1', ...(init.headers || {}) }, signal: AbortSignal.timeout(120_000) });
}
const jsonPost = (user, path, data) => call(user, path, { body: JSON.stringify(data), headers: { 'content-type': 'application/json' } });

// Slow down password guessing from one address before it reaches piksnic.
const misses = new Map();
const blocked = (ip) => { const m = misses.get(ip); return m && m.until > Date.now() && m.n >= 10; };
const miss = (ip) => { const m = misses.get(ip); const now = Date.now(); misses.set(ip, m && m.until > now ? { n: m.n + 1, until: m.until } : { n: 1, until: now + 900_000 }); };

// ---------- the queue: every photo file in the spool folder until piksnic has it ----------
const state = new Map(); // path -> { attempts, nextAt, firstAt }
const busy = new Set(), busyUsers = new Set(), writing = new Set();
const stats = { uploaded: 0, duplicates: 0, failed: 0, skipped: 0, lastUpload: null };

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.') || e.name === '_failed') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p)); else out.push(p);
  }
  return out;
}
const userOf = (p) => relative(CFG.spool, p).split(/[\\/]/)[0];

async function giveUp(user, file, message, keep) {
  stats.failed++;
  log('failed', user, basename(file), message);
  await jsonPost(user, 'failed', { filename: basename(file), message }).catch(() => {});
  state.delete(file);
  if (keep) { const to = join(CFG.spool, '_failed', user, `${Date.now()}-${basename(file)}`); await mkdir(dirname(to), { recursive: true }); await rename(file, to).catch(() => {}); }
  else await unlink(file).catch(() => {});
}

function retryLater(file, s, ms) { s.attempts++; s.nextAt = Date.now() + ms; state.set(file, s); }

async function processFile(file) {
  const user = userOf(file);
  const s = state.get(file) || { attempts: 0, nextAt: 0, firstAt: Date.now() };
  const name = basename(file);
  if (!PHOTO.has(extname(name).toLowerCase())) {
    // RAW, HEIF and video files are not sent: cameras should send JPEG (or RAW+JPEG) to piksnic.
    stats.skipped++;
    await jsonPost(user, 'failed', { filename: name, skipped: true, message: 'Not a JPEG. Set the camera to send JPEG files.' }).catch(() => {});
    await unlink(file).catch(() => {});
    return;
  }
  try {
    const buf = await readFile(file);
    const hash = createHash('sha256').update(buf).digest('hex');
    let r = await jsonPost(user, 'check', { hash, filename: name });
    if (r.ok && (await r.json()).duplicate) { stats.duplicates++; state.delete(file); await unlink(file); log('duplicate', user, name); return; }
    if (!r.ok) throw Object.assign(new Error(await errorText(r)), { status: r.status });
    const p = await preparePhoto(buf);
    const form = new FormData();
    form.append('full', new Blob([p.full], { type: 'image/jpeg' }), 'full.jpg');
    form.append('thumb', new Blob([p.thumb], { type: 'image/jpeg' }), 'thumb.jpg');
    form.append('faces', JSON.stringify(p.faces));
    if (p.faceError) form.append('faces_failed', '1');
    form.append('width', String(p.width)); form.append('height', String(p.height));
    form.append('filename', name); form.append('content_hash', hash);
    if (buf.length <= ORIGINAL_MAX) form.append('original', new Blob([buf], { type: 'image/jpeg' }), name);
    r = await call(user, 'upload', { body: form });
    if (!r.ok) throw Object.assign(new Error(await errorText(r)), { status: r.status });
    const out = await r.json();
    stats[out.duplicate ? 'duplicates' : 'uploaded']++; stats.lastUpload = new Date().toISOString();
    state.delete(file); await unlink(file);
    log(out.duplicate ? 'duplicate' : 'uploaded', user, name, `${p.faces.length} faces`);
  } catch (e) {
    const status = e.status || 0, age = Date.now() - s.firstAt;
    if (status === 401) return giveUp(user, file, e.message, true); // login turned off or changed
    if ([400, 404, 413, 415].includes(status)) return giveUp(user, file, e.message, false);
    if (status === 403) { // storage full, plan or package: the photographer can fix it, so keep trying for a day
      if (age > 86_400_000) return giveUp(user, file, e.message, true);
      return retryLater(file, s, 600_000);
    }
    if (age > 2 * 86_400_000) return giveUp(user, file, e.message || 'Could not reach piksnic', true);
    retryLater(file, s, Math.min(600_000, 5000 * 2 ** s.attempts)); // network, 409, 429, 5xx
    log('retry', user, name, `#${s.attempts}`, e.message);
  }
}
async function errorText(r) { try { return (await r.json()).error || `HTTP ${r.status}`; } catch { return `HTTP ${r.status}`; } }

let scanning = false;
async function scan() {
  if (scanning) return; scanning = true;
  try {
    const now = Date.now();
    for (const file of await walk(CFG.spool)) {
      if (busy.size >= CFG.concurrency) break;
      const user = userOf(file);
      if (busy.has(file) || writing.has(file) || busyUsers.has(user) || !creds[user]) continue;
      if ((state.get(file)?.nextAt || 0) > now) continue;
      const st = await stat(file).catch(() => null);
      if (!st || now - st.mtimeMs < 1500) continue; // still arriving
      busy.add(file); busyUsers.add(user); // one photo at a time per camera login keeps duplicate checks exact
      processFile(file).finally(() => { busy.delete(file); busyUsers.delete(user); setImmediate(scan); });
    }
  } finally { scanning = false; }
}

// ---------- FTP/FTPS ----------
// Files are written into spool/<camera username>/…; uploads over the size limit are cut off.
class SpoolFS extends FtpSrv.FileSystem {
  write(fileName, opts) {
    const { stream, clientPath } = super.write(fileName, opts);
    const fsPath = this._resolvePath(fileName).fsPath;
    writing.add(fsPath);
    // Count bytes on the file stream itself (ftp-srv ends uploads by emitting 'close' on the stream it gets).
    let bytes = 0;
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => {
      bytes += chunk.length;
      if (bytes > CFG.maxFile) { stream.destroy(new Error('File too large')); return false; }
      return write(chunk, ...rest);
    };
    const done = () => { writing.delete(fsPath); setTimeout(scan, 1600); };
    stream.once('finish', done); stream.once('error', done);
    return { stream, clientPath };
  }
  read() { throw new FtpSrv.ftpErrors.FileSystemError('Downloads are not available'); }
}

function startFtp(url) {
  const ftp = new FtpSrv({
    url, tls, pasv_url: CFG.pasvUrl, pasv_min: CFG.pasvMin, pasv_max: CFG.pasvMax, anonymous: false,
    greeting: ['piksnic live camera upload'], blacklist: ['SITE', 'RETR'],
  });
  ftp.on('login', async ({ connection, username, password }, resolveLogin, reject) => {
    const ip = connection.ip;
    const user = String(username || '').trim().toLowerCase();
    if (blocked(ip)) return reject(new Error('Too many wrong logins. Wait 15 minutes.'));
    if (CFG.requireTls && !connection.secure) return reject(new Error('Use FTPS (FTP with TLS).'));
    if (!/^pk[a-z0-9]{8}$/.test(user)) { miss(ip); return reject(new Error('Wrong username or password')); }
    try {
      const r = await fetch(CFG.api + '/api/live/relay/login', { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64'), 'user-agent': 'piksnic-relay/1' }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) { if (r.status === 401) miss(ip); const why = await errorText(r); log('login refused', user, ip, why); return reject(new Error(why)); }
      const info = await r.json();
      if (creds[user] !== password) { creds[user] = password; await saveCreds(); }
      const root = join(CFG.spool, user);
      await mkdir(root, { recursive: true });
      log('login', user, ip, info.project);
      resolveLogin({ fs: new SpoolFS(connection, { root, cwd: '/' }) });
    } catch (e) { reject(new Error('piksnic could not be reached. The camera will try again.')); log('login error', e.message); }
  });
  ftp.on('client-error', ({ context, error }) => log('client error', context, error?.message));
  return ftp.listen().then(() => log('FTP listening on', url, tls ? '(FTPS available)' : '(no TLS certificate: plain FTP only)'));
}

await mkdir(CFG.spool, { recursive: true });
if (existsSync(credsFile)) creds = JSON.parse(await readFile(credsFile, 'utf8'));
loadFaces().then(() => log('face recognition ready')).catch((e) => log('face recognition failed to load; photos upload and are scanned later in the dashboard:', e.message));
await startFtp(`ftp://${CFG.host}:${CFG.port}`);
if (CFG.implicitPort && tls) await startFtp(`ftps://${CFG.host}:${CFG.implicitPort}`);
setInterval(scan, 3000); scan();
if (CFG.healthPort) createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, queued: state.size, busy: busy.size, ...stats }));
}).listen(CFG.healthPort, '127.0.0.1');
