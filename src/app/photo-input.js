// Decode camera/phone photos before the existing JPEG gallery preparation step.
// The HEIC decoder is loaded only when the browser cannot decode a HEIC itself.
export async function photoBitmap(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (nativeError) {
    const header = new TextDecoder('latin1').decode(await file.slice(0, 64).arrayBuffer());
    const heic = /\.(heic|heif)$/i.test(file.name || '') || /^image\/hei[cf]/i.test(file.type) ||
      (header.slice(4, 8) === 'ftyp' && /heic|heix|hevc|hevx|mif1|msf1/.test(header));
    if (!heic) throw new Error('This photo could not be read. Choose a valid JPG, PNG, WebP or HEIC/HEIF photo.', { cause: nativeError });
    try {
      const { heicTo } = await import('heic-to/csp');
      const jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
      return await createImageBitmap(jpeg, { imageOrientation: 'from-image' });
    } catch (cause) {
      throw new Error('This HEIC/HEIF photo could not be converted. Try exporting it as JPEG from your photo app.', { cause });
    }
  }
}
