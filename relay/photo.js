// Prepares one camera photo like the browser upload (src/app/faces.js preparePhoto):
// a display JPEG (max 2048 px, under 1.8 MB), a 520 px preview, and the 128-number face codes.
// Face codes come from the same face-api browser build and the same steps as the dashboard, run in a hidden
// Chromium, so relay photos match guest selfies exactly like browser uploads do. (Node builds of the model
// resize images differently and miss small faces.)
import sharp from 'sharp';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const MODELS = process.env.MODELS_DIR || fileURLToPath(new URL('../public/models', import.meta.url));
const FACE_API = require.resolve('@vladmandic/face-api/dist/face-api.esm.js');
let ready = null;

export function loadFaces() {
  if (!ready) {
    ready = (async () => {
      const browser = await chromium.launch({ args: ['--disable-gpu'] });
      const page = await browser.newPage();
      await page.route('http://relay.local/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/face-api.js') return route.fulfill({ body: readFileSync(FACE_API), contentType: 'text/javascript' });
        if (path.startsWith('/models/') && !path.includes('..')) return route.fulfill({ body: readFileSync(join(MODELS, path.slice(8))), contentType: path.endsWith('.json') ? 'application/json' : 'application/octet-stream' });
        return route.fulfill({ body: '<!doctype html><title>faces</title>', contentType: 'text/html' });
      });
      await page.goto('http://relay.local/');
      await page.evaluate(async () => {
        const faceapi = await import('/face-api.js');
        try { await faceapi.tf.setBackend('webgl'); await faceapi.tf.ready(); } catch { await faceapi.tf.setBackend('cpu'); await faceapi.tf.ready(); }
        await Promise.all([faceapi.nets.ssdMobilenetv1.loadFromUri('/models'), faceapi.nets.faceLandmark68Net.loadFromUri('/models'), faceapi.nets.faceRecognitionNet.loadFromUri('/models')]);
        // Same steps as descriptorsOf(drawScaled(img, 1280)) in src/app/faces.js.
        window.faceCodes = async (b64) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const img = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
          const k = Math.min(1, 1280 / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close();
          const found = await faceapi.detectAllFaces(c, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 })).withFaceLandmarks().withFaceDescriptors();
          return found.slice(0, 60).map((f) => { const u = new Uint8Array(f.descriptor.buffer, f.descriptor.byteOffset, f.descriptor.byteLength); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); });
        };
      });
      browser.on('disconnected', () => { ready = null; });
      return page;
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

let chain = Promise.resolve();
export function faceCodes(input) {
  // One photo at a time; the original bytes go in, exactly as the browser upload reads the file.
  const run = chain.then(async () => {
    const page = await loadFaces();
    return page.evaluate((b64) => window.faceCodes(b64), Buffer.from(input).toString('base64'));
  });
  chain = run.catch(() => {});
  return run;
}

const jpeg = (input, side, quality) => sharp(input).rotate()
  .resize(side, side, { fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });

export async function preparePhoto(input) {
  let full = await jpeg(input, 2048, 85);
  if (full.data.length > 1_800_000) full = await jpeg(input, 2048, 70);
  if (full.data.length > 1_800_000) full = await jpeg(input, 1600, 70);
  const thumb = await jpeg(input, 520, 78);
  let faces = [], faceError = '';
  try { faces = await faceCodes(input); } catch (e) { faceError = e.message || String(e); }
  return { full: full.data, thumb: thumb.data, width: full.info.width, height: full.info.height, faces, faceError };
}
