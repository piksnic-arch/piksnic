import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { detectMedia, importPath, rawPhoto } from '../src/app/import-types.js';
import { extractZip } from '../src/app/import-zip.js';
import { fetchImportSource, galleryDownloads, sourceFilename } from '../worker/imports.js';
import { sourceURL } from '../worker/index.js';

const bytes = (...parts) => Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p)));
const pad = n => Buffer.alloc(n);
test('detects photos, videos and ZIPs from contents, not names', () => {
  const cases = {
    jpg: bytes([255,216,255,224]), png: bytes('\x89PNG\r\n\x1a\n'), webp: bytes('RIFF', pad(4), 'WEBPVP8 '), gif: bytes('GIF89a'),
    bmp: bytes('BM', pad(30)), tif: bytes('II*\0'), avif: bytes(pad(4), 'ftypavif', pad(8)), heic: bytes(pad(4), 'ftypheic', pad(8)),
    mov: bytes(pad(4), 'ftypqt  ', pad(8)), mp4: bytes(pad(4), 'ftypisom', pad(8)), webm: bytes([0x1a,0x45,0xdf,0xa3], 'webm'.padEnd(32)), zip: bytes('PK\x03\x04'),
  };
  for (const [ext, b] of Object.entries(cases)) assert.equal(detectMedia(b)?.ext, ext, ext);
  assert.equal(detectMedia(bytes('<html>')), null);
  assert(rawPhoto('A.CR3') && !rawPhoto('a.jpg'));
});
test('rejects unsafe paths', () => {
  for (const p of ['../x.jpg', 'a//b.jpg', '/abs.jpg', 'a\\b.jpg', 'C:/x.jpg', 'a/./b.jpg', '']) assert.throws(() => importPath(p), p);
  assert.equal(importPath('Wedding/Day 1/a.jpg'), 'Wedding/Day 1/a.jpg');
});
const zipOf = (py) => { const dir = mkdtempSync(tmpdir() + '/zip-'); execFileSync('python3', ['-c', `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\n${py}\nz.close()`, dir + '/t.zip']); return new File([readFileSync(dir + '/t.zip')], 't.zip'); };
test('extracts deflated ZIPs with their folder structure and skips system files', async () => {
  const files = await extractZip(zipOf(`z.writestr('Wedding/Day 1/a.jpg', b'\\xff\\xd8\\xff'+b'x'*5000)\nz.writestr('Wedding/Day 2/clip.mp4', b'v')\nz.writestr('__MACOSX/._a.jpg', b'junk')\nz.writestr('Wedding/', b'')`));
  assert.deepEqual(files.map(f => f.path), ['Wedding/Day 1/a.jpg', 'Wedding/Day 2/clip.mp4']);
  assert.equal(files[0].file.size, 5003);
});
test('blocks zip-slip, duplicates, encryption and zip bombs', async () => {
  await assert.rejects(extractZip(zipOf(`z.writestr('../evil.jpg', b'x')`)), /Unsafe/);
  await assert.rejects(extractZip(zipOf(`z.writestr('a.jpg', b'x')\nz.writestr('a.jpg', b'y')`)), /duplicate/);
  await assert.rejects(extractZip(zipOf(`z.writestr('big.jpg', b'\\0'*(36*1024*1024))`)), /safe limit/);
  const enc = new Uint8Array(await zipOf(`z.writestr('a.jpg', b'x')`).arrayBuffer()), v = new DataView(enc.buffer);
  for (let i = 0; i < enc.length - 4; i++) { const sig = v.getUint32(i, true); if (sig === 0x04034b50) v.setUint16(i + 6, 1, true); if (sig === 0x02014b50) v.setUint16(i + 8, 1, true); }
  await assert.rejects(extractZip(new File([enc], 'e.zip')), /Password/);
  await assert.rejects(extractZip(new File([bytes('PK\x03\x04garbage')], 'bad.zip')), /Invalid/);
});
test('cloud and gallery links stay on supported hosts', () => {
  assert.match(sourceURL('https://drive.google.com/file/d/abc_1/view').href, /usercontent.*id=abc_1/);
  assert.equal(sourceURL('https://www.dropbox.com/scl/fi/x/w.zip?dl=0').searchParams.get('dl'), '1');
  assert(sourceURL('https://1drv.ms/u/s!abc'));
  for (const u of ['http://dropbox.com/a', 'https://evil.test/a.jpg', 'https://pixieset.com.evil.test/x', 'https://drive.google.com/drive/folders/x', 'https://user:pw@dropbox.com/a']) assert.throws(() => sourceURL(u), u);
  const html = '<a href="/d/one.jpg">x</a><a download href="https://images.pixieset.com/2">y</a><a href="https://evil.test/x.zip">z</a><a href="/page">p</a><a href="/d/one.jpg">dup</a>';
  assert.deepEqual(galleryDownloads(html, 'https://studio.pixieset.com/g/', sourceURL).map(x => x.url), ['https://studio.pixieset.com/d/one.jpg', 'https://images.pixieset.com/2']);
  assert.equal(sourceFilename('attachment; filename="../../x/Bride 1.JPG"', 'https://a/b', 'jpg'), 'Bride 1.JPG');
  assert.equal(sourceFilename(null, 'https://dl.dropbox.com/s/1/', 'zip'), 'import.zip');
});
const h = { sourceURL, need(ok, status, message) { if (!ok) { const e = new Error(message); e.status = status; throw e; } }, json: (b) => Response.json(b) };
const mock = routes => async url => { const r = routes[String(url)]; if (!r) throw new Error('unexpected fetch ' + url); return r(); };
test('link downloads: files, redirects, gallery pages, private pages, limits', async () => {
  const jpg = bytes([255,216,255,224], 'jpegdata');
  let r = await fetchImportSource({ url: 'https://www.dropbox.com/s/a/x.jpg?dl=0' }, h, mock({
    'https://www.dropbox.com/s/a/x.jpg?dl=1': () => new Response(null, { status: 302, headers: { location: 'https://uc.dropboxusercontent.com/f' } }),
    'https://uc.dropboxusercontent.com/f': () => new Response(jpg, { headers: { 'content-disposition': 'attachment; filename="Haldi 01.jpg"' } }),
  }));
  assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.equal(decodeURIComponent(r.headers.get('x-import-filename')), 'Haldi 01.jpg');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), jpg);
  await assert.rejects(fetchImportSource({ url: 'https://www.dropbox.com/a' }, h, mock({ 'https://www.dropbox.com/a?dl=1': () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }) })), /unsupported host/);
  r = await fetchImportSource({ url: 'https://s.pixieset.com/g' }, h, mock({ 'https://s.pixieset.com/g': () => new Response('<a href="/all.zip">Download all</a>', { headers: { 'content-type': 'text/html' } }) }));
  assert.deepEqual((await r.json()).entries, [{ url: 'https://s.pixieset.com/all.zip' }]);
  await assert.rejects(fetchImportSource({ url: 'https://s.pixieset.com/p' }, h, mock({ 'https://s.pixieset.com/p': () => new Response('<form>password</form>', { headers: { 'content-type': 'text/html' } }) })), /No public downloads/);
  await assert.rejects(fetchImportSource({ url: 'https://s.pixieset.com/n' }, h, mock({ 'https://s.pixieset.com/n': () => new Response('no', { status: 403 }) })), /unavailable/);
  await assert.rejects(fetchImportSource({ url: 'https://s.pixieset.com/b' }, h, mock({ 'https://s.pixieset.com/b': () => new Response(new Uint8Array(36 * 1024 * 1024)) })), /limit/);
});
