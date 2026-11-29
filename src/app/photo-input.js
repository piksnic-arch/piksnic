// Decode camera/phone photos before the existing JPEG gallery preparation step.
// The HEIC decoder is loaded only when the browser cannot decode a HEIC itself.
export async function photoBitmap(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (nativeError) {
    const header = new TextDecoder('latin1').decode(await file.slice(0, 64).arrayBuffer());
    if (/^(II\*\x00|MM\x00\*)/.test(header)) {
      try {
        const { default: UTIF } = await import('utif');
        const buffer = await file.arrayBuffer(), pages = UTIF.decode(buffer), page = pages[0];
        if (page) { page.width = page.t256?.[0]; page.height = page.t257?.[0]; }
        if (!page || !page.width || !page.height || page.width * page.height > 40_000_000 || page.width > 16384 || page.height > 16384) throw new Error('Invalid or oversized TIFF.');
        // Camera RAW TIFF containers use a CFA photometric interpretation, not a display image.
        if (page.t262?.[0] === 32803 || page.t50706) throw new Error('Export camera RAW as TIFF or JPEG first.');
        UTIF.decodeImage(buffer, page);
        const canvas = document.createElement('canvas'); canvas.width = page.width; canvas.height = page.height;
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(UTIF.toRGBA8(page)), page.width, page.height), 0, 0);
        return await createImageBitmap(canvas);
      } catch (cause) { throw new Error('This TIFF could not be read. Export a standard RGB TIFF or JPEG and try again.', { cause }); }
    }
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
