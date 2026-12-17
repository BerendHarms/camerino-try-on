import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createCamerino } from '../src/server.mjs';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// A solid-colour PNG, enough for header parsing and the demo provider.
export function makePng(width = 4, height = 6, rgb = [200, 80, 60]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const pngDataUrl = (...args) => `data:image/png;base64,${makePng(...args).toString('base64')}`;

// A fake "store" serving product pages and images on localhost.
export async function startFixtureStore() {
  const garment = makePng(10, 12, [20, 60, 160]);
  const server = http.createServer((req, res) => {
    if (req.url === '/img/jacket.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(garment);
    }
    if (req.url === '/img/redirect') {
      res.writeHead(302, { Location: '/img/jacket.png' });
      return res.end();
    }
    if (req.url === '/p/jacket') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(`<!doctype html><html><head><title>Wool jacket | Shop</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Wool Jacket","image":["/img/jacket.png"],"brand":{"@type":"Brand","name":"Acme"},"offers":{"@type":"Offer","price":"129.00","priceCurrency":"EUR"}}</script>
</head><body><h1>Wool Jacket</h1></body></html>`);
    }
    res.writeHead(404);
    res.end('nope');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

export async function startCamerino(extraEnv = {}, opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'camerino-test-'));
  const app = createCamerino({
    env: {
      CAMERINO_DATA_DIR: dataDir,
      CAMERINO_TOKEN: 'test-token',
      CAMERINO_PROVIDER: 'demo',
      CAMERINO_ALLOW_PRIVATE_FETCH: '1',
      ...extraEnv,
    },
    ...opts,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const api = async (method, p, body, { token = 'test-token', raw = false } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (raw) return res;
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, body: json, text, headers: res.headers };
  };
  return {
    ...app,
    base,
    dataDir,
    api,
    close: async () => {
      await new Promise((r) => app.server.close(r));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export async function waitFor(fn, { timeout = 5000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, interval));
  }
}
