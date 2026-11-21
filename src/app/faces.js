// Face recognition runs in the browser: photos and selfies are turned into face "fingerprints"
// (128 numbers each) which the server compares. Models load on first use.

let ready = null;

export function loadFaces() {
  if (!ready) {
    ready = (async () => {
      const faceapi = await import('@vladmandic/face-api');
      try { await faceapi.tf.setBackend('webgl'); await faceapi.tf.ready(); }
      catch { await faceapi.tf.setBackend('cpu'); await faceapi.tf.ready(); }
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri('/models'),
        faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
      ]);
      return faceapi;
    })();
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
  if (source instanceof Blob) return createImageBitmap(source, { imageOrientation: 'from-image' });
  return source; // already an image, canvas or video element
}

function drawScaled(img, maxSide) {
  const w = img.videoWidth || img.width, h = img.videoHeight || img.height;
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
  const found = await faceapi.detectAllFaces(canvas, options).withFaceLandmarks().withFaceDescriptors();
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
  const found = await descriptorsOf(drawScaled(img, 1280));
  return { full, thumb, width: big.width, height: big.height, faces: found.map((f) => toB64(f.descriptor)) };
}

// Reads one face from a selfie (an image file or a <video> frame). Returns null when no face is clear.
export async function selfieDescriptor(source) {
  const img = await bitmapOf(source);
  const c = drawScaled(img, 960);
  const found = await descriptorsOf(c, 0.4);
  if (!found.length) return null;
  const biggest = found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
  return toB64(biggest.descriptor);
}
