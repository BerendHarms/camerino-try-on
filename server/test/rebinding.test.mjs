import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import { after, mock, test } from 'node:test';
import zlib from 'node:zlib';
import { fetchHtml, fetchImage } from '../src/images.mjs';
import { guardedLookup } from '../src/netguard.mjs';
import { makePng } from './helpers.mjs';

async function serve(handler) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    handler(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    hits: () => hits,
    close: () => {
      server.closeAllConnections();
      return new Promise((r) => server.close(r));
    },
  };
}

// The first answer for a name is public, the answer at connect time is internal.
test('a name that changes to an internal address after the check is refused', async () => {
  const inner = await serve((req, res) => res.end(makePng()));
  mock.method(dns.promises, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  mock.method(dns, 'lookup', (host, options, cb) => {
    const list = [{ address: '127.0.0.1', family: 4 }];
    process.nextTick(() => (options.all ? cb(null, list) : cb(null, list[0].address, 4)));
  });
  try {
    await assert.rejects(fetchImage(`http://rebind.example:${inner.port}/a.png`), /not reachable/);
    assert.equal(inner.hits(), 0, 'no request reached the internal service');
  } finally {
    mock.restoreAll();
    await inner.close();
  }
});

const PAGE = '<title>Wool jacket</title>'.repeat(50);
const endless = (res, stream = res) => {
  const block = Buffer.alloc(256 * 1024);
  const write = () => {
    while (!res.destroyed && stream.write(block));
    if (!res.destroyed) stream.once('drain', write);
  };
  write();
};
const store = await serve((req, res) => {
  const [, kind, arg] = req.url.split('/');
  if (kind === 'page') {
    const encode = { gzip: zlib.gzipSync, deflate: zlib.deflateSync, br: zlib.brotliCompressSync }[arg];
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': arg });
    return res.end(encode(PAGE));
  }
  if (kind === 'encoding') {
    res.writeHead(200, { 'Content-Encoding': arg });
    return res.end(makePng());
  }
  if (kind === 'redirect') {
    res.writeHead(302, { Location: '/a.png' });
    return endless(res); // a body that nobody reads must not keep the connection open
  }
  if (kind === 'loop') {
    res.writeHead(302, { Location: '/loop' });
    return res.end();
  }
  if (kind === 'endless') return endless(res);
  if (kind === 'bomb') {
    res.writeHead(200, { 'Content-Encoding': 'gzip' });
    const gzip = zlib.createGzip();
    gzip.pipe(res);
    return endless(res, gzip);
  }
  if (kind === 'declared') {
    res.writeHead(200, { 'Content-Length': 50 * 1024 * 1024 });
    return endless(res);
  }
  if (kind === 'cut') {
    res.writeHead(200, { 'Content-Length': 1000 });
    res.write(makePng());
    return setTimeout(() => res.destroy(), 20);
  }
  if (kind === 'missing') {
    res.writeHead(404);
    return res.end('nope');
  }
  res.writeHead(200, { 'Content-Type': 'image/png' });
  res.end(makePng(10, 12));
});
after(() => store.close());
const base = `http://127.0.0.1:${store.port}`;
const open = { allowPrivate: true };

test('downloads images and compressed pages, and follows redirects', async () => {
  assert.equal((await fetchImage(`${base}/a.png`, open)).mime, 'image/png');
  assert.equal((await fetchImage(`${base}/redirect`, open)).mime, 'image/png');
  for (const encoding of ['gzip', 'deflate', 'br']) {
    assert.equal((await fetchHtml(`${base}/page/${encoding}`, open)).html, PAGE, encoding);
  }
});

test('stops a body over the limit, with or without an honest size', async () => {
  for (const path of ['endless', 'bomb', 'declared']) await assert.rejects(fetchImage(`${base}/${path}`, open), /too large/, path);
});

test('a broken or hostile answer is an error, not a crash', async () => {
  await assert.rejects(fetchImage(`${base}/missing`, open), /HTTP 404/);
  await assert.rejects(fetchImage(`${base}/loop`, open), /Too many redirects/);
  await assert.rejects(fetchImage(`${base}/cut`, open));
  await assert.rejects(fetchImage(`${base}/encoding/gzip`, open));
  assert.equal((await fetchImage(`${base}/encoding/constructor`, open)).mime, 'image/png');
});

test('each redirect is checked too', async () => {
  // The shop has a public address, but it redirects to an internal one.
  mock.method(dns.promises, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  const fetchImpl = async () => new Response(null, { status: 302, headers: { Location: `${base}/a.png` } });
  const before = store.hits();
  try {
    await assert.rejects(fetchImage('http://shop.example/a.png', { fetchImpl }), /not reachable/);
    assert.equal(store.hits(), before);
  } finally {
    mock.restoreAll();
  }
});

test('the lookup passes public addresses on in both callback forms', async () => {
  const list = [{ address: '8.8.8.8', family: 4 }, { address: '2606:4700::1111', family: 6 }];
  let answer = list;
  mock.method(dns, 'lookup', (host, options, cb) => cb(null, answer));
  const call = (options) => new Promise((resolve) => guardedLookup('shop.example', options, (...args) => resolve(args)));
  try {
    assert.deepEqual(await call({ all: true }), [null, list]);
    assert.deepEqual(await call({}), [null, '8.8.8.8', 4]);
    answer = [...list, { address: '::ffff:7f00:1', family: 6 }];
    assert.match((await call({ all: true }))[0].message, /not reachable/);
  } finally {
    mock.restoreAll();
  }
});
