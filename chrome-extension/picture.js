// Makes a picture ready to send: small enough, the right way up, and without
// what a camera writes into it (place, time, device). Also used by the forms on
// the website (src/components/apps/AppForm.tsx).

const MAX_SIDE = 1600;
// What the server takes (LIMITS.imageBytes in src/modules/apps/fields.ts).
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_ORIGINAL_BYTES = 50 * 1024 * 1024;

// Looks at the content: names and types given by websites and phones are often wrong.
async function kindOf(blob) {
  const text = new TextDecoder('latin1').decode(await blob.slice(0, 1000).arrayBuffer());
  if (text.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (text.startsWith('\x89PNG')) return 'png';
  if (/^ftyp(hei|hev|mif1|msf1)/.test(text.slice(4))) return 'heic';
  if (/^\s*<[^]*<?svg/i.test(text)) return 'svg';
  return 'other';
}

const WHY_NOT = {
  heic: 'This is a HEIC photo, which Chrome can\u2019t open. Save it as JPEG, or take a screenshot of it and paste that.',
  svg: 'SVG drawings can\u2019t be used. Take a screenshot of it and paste that.',
  other: 'This picture can\u2019t be opened. Use a PNG, JPEG, WebP or GIF picture, or paste a screenshot.',
};

/** Returns a new File (JPEG, or PNG when that is smaller), or throws an Error that says why it can't. */
export async function preparePicture(file) {
  if (file.size > MAX_ORIGINAL_BYTES) throw new Error('This picture is bigger than 50 MB. Use a smaller one.');
  const kind = await kindOf(file);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(WHY_NOT[kind] ?? WHY_NOT.other);
  }

  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = 'white'; // see-through parts would turn black in a JPEG
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  let best = null;
  for (const quality of [0.85, 0.7, 0.5]) {
    best = await encode('image/jpeg', quality);
    if (best && best.size <= MAX_BYTES) break;
  }
  // Screenshots and drawings are often smaller, and sharper, as PNG.
  const png = kind === 'jpeg' ? null : await encode('image/png');
  if (png && (!best || png.size < best.size)) best = png;
  if (!best || best.size > MAX_BYTES) throw new Error('This picture is too big. Use a smaller one.');
  const name = (file.name || 'picture').replace(/\.\w+$/, '');
  return new File([best], `${name}.${best.type === 'image/png' ? 'png' : 'jpg'}`, { type: best.type });
}
