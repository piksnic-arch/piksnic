// Face recognition runs in the browser: photos and selfies are turned into face "fingerprints"
// (128 numbers each) which the server compares. Models load on first use.

import { photoBitmap } from './photo-input.js';

let ready = null;
const timed = (promise, ms, message) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
};

export function loadFaces() {
  if (!ready) {
    ready = timed((async () => {
      const faceapi = await import('@vladmandic/face-api');
      try { await faceapi.tf.setBackend('webgl'); await faceapi.tf.ready(); }
      catch { await faceapi.tf.setBackend('cpu'); await faceapi.tf.ready(); }
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri('/models'),
        faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
      ]);
      return faceapi;
    })(), 30000, 'Face recognition could not load. Check your connection and try again.');
    ready.catch(() => { ready = null; });
  }
  return ready;
}

function toB64(float32) {
  const bytes = new Uint8Array(float32.buffer, float32.byteOffset, float32.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

async function bitmapOf(source) {
  if (source instanceof Blob) return photoBitmap(source);
  return source; // already an image, canvas or video element
}

function drawScaled(img, maxSide) {
  const w = img.videoWidth || img.width, h = img.videoHeight || img.height;
  if (!(w > 0 && h > 0)) throw new Error('No camera image is ready. Retry the camera or upload a clear portrait.');
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}
const toJpeg = (canvas, q) => new Promise((res) => canvas.toBlob(res, 'image/jpeg', q));

async function descriptorsOf(canvas, minConfidence = 0.5) {
  const faceapi = await loadFaces();
  const options = new faceapi.SsdMobilenetv1Options({ minConfidence });
  const found = await timed(faceapi.detectAllFaces(canvas, options).withFaceLandmarks().withFaceDescriptors(), 30000, 'Reading your face took too long. Try a smaller photo or a different browser.');
  return found;
}

// Prepares one photo for upload: a large JPEG, a small preview, and every face found in it.
export async function preparePhoto(file) {
  const img = await bitmapOf(file);
  const big = drawScaled(img, 2048);
  let full = await toJpeg(big, 0.85);
  if (full.size > 1_800_000) full = await toJpeg(big, 0.7);
  if (full.size > 1_800_000) full = await toJpeg(drawScaled(img, 1600), 0.7);
  const thumb = await toJpeg(drawScaled(img, 520), 0.78);
  // A model/network failure must not discard an otherwise valid upload.
  let found = [], faceError = '';
  try { found = await descriptorsOf(drawScaled(img, 1280)); } catch (ex) { faceError = ex.message; }
  img.close?.();
  return { full, thumb, width: big.width, height: big.height, faces: found.map((f) => toB64(f.descriptor)), faceError };
}

// Re-index already uploaded photos without uploading or compressing them again.
export async function photoDescriptors(source) {
  const img = await bitmapOf(source);
  try { return (await descriptorsOf(drawScaled(img, 1280))).map(f => toB64(f.descriptor)); }
  finally { if (source instanceof Blob) img.close?.(); }
}

// Reads one face from a selfie (an image file or a <video> frame). Returns null when no face is clear.
export async function selfieDescriptor(source) {
  const img = await bitmapOf(source);
  try {
    const c = drawScaled(img, 960);
    const found = await descriptorsOf(c, 0.4);
    if (!found.length) return null;
    const biggest = found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    return toB64(biggest.descriptor);
  } finally { if (source instanceof Blob) img.close?.(); }
}
