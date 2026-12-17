import { assertPublicUrl } from './netguard.mjs';

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const SUPPORTED = new Set(['image/jpeg', 'image/png', 'image/webp']);
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export function sniffMime(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buf.length >= 6 && buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand.startsWith('avi')) return 'image/avif';
    if (brand.startsWith('hei') || brand.startsWith('mif')) return 'image/heic';
  }
  if (buf.length >= 5 && /^\s*<(\?xml|svg)/i.test(buf.toString('utf8', 0, 64))) return 'image/svg+xml';
  return null;
}

export function extFor(mime) {
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[mime] || 'bin';
}

function assertSupported(buf) {
  const mime = sniffMime(buf);
  if (!mime) throw new Error('That file is not an image');
  if (!SUPPORTED.has(mime)) {
    const name = mime.split('/')[1].toUpperCase();
    throw new Error(`${name} images are not supported yet; use a JPEG, PNG or WebP image`);
  }
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('Image is larger than 15 MB');
  return mime;
}

export function decodeDataUrl(dataUrl) {
  const match = /^data:([\w/+.-]+)?(;[\w=-]+)*;base64,(.*)$/s.exec(String(dataUrl || ''));
  if (!match) throw new Error('Expected a base64 data URL');
  const buf = Buffer.from(match[3], 'base64');
  return { mime: assertSupported(buf), buf };
}

export function imageFromBuffer(buf) {
  return { mime: assertSupported(buf), buf };
}

export function toDataUrl({ mime, buf }) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

// Width/height from the file header, without decoding the image.
export function imageSize(buf) {
  const mime = sniffMime(buf);
  if (mime === 'image/png' && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isSof) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  if (mime === 'image/webp' && buf.length >= 30) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
  }
  return null;
}

async function guardedFetch(rawUrl, { allowPrivate, accept, referer, maxBytes, fetchImpl = fetch }) {
  let url = rawUrl;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublicUrl(url, { allowPrivate });
    const res = await fetchImpl(url, {
      redirect: 'manual',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9,it;q=0.8',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    if (!res.ok) throw new Error(`The store returned HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes) throw new Error('File is too large');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('File is too large');
    return { buf, finalUrl: url, contentType: res.headers.get('content-type') || '' };
  }
  throw new Error('Too many redirects');
}

export async function fetchImage(url, { referer, allowPrivate = false, fetchImpl } = {}) {
  const { buf } = await guardedFetch(url, {
    allowPrivate,
    referer,
    fetchImpl,
    // Ask for formats the try-on models accept; many CDNs otherwise serve AVIF.
    accept: 'image/webp,image/png,image/jpeg;q=0.9,*/*;q=0.5',
    maxBytes: MAX_IMAGE_BYTES,
  });
  return imageFromBuffer(buf);
}

export async function fetchHtml(url, { allowPrivate = false, fetchImpl } = {}) {
  const { buf, finalUrl } = await guardedFetch(url, {
    allowPrivate,
    fetchImpl,
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    maxBytes: 5 * 1024 * 1024,
  });
  return { html: buf.toString('utf8'), finalUrl };
}
