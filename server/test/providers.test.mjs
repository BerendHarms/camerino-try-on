import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFashnProvider } from '../src/providers/fashn.mjs';
import { createGeminiProvider } from '../src/providers/gemini.mjs';
import { createProviders } from '../src/providers/index.mjs';
import { makePng, pngDataUrl, startCamerino, waitFor } from './helpers.mjs';

const person = { mime: 'image/png', buf: makePng(30, 40) };
const garment = { mime: 'image/png', buf: makePng(10, 10, [0, 0, 255]), title: 'Blue shirt', brand: 'Acme' };
const output = makePng(30, 40, [1, 2, 3]);

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
    const { status = 200, json, bytes } = await handler(String(url), init, calls.length);
    return new Response(bytes ?? JSON.stringify(json), { status, headers: { 'Content-Type': bytes ? 'image/png' : 'application/json' } });
  };
  fn.calls = calls;
  return fn;
}

test('Gemini: sends prompt + shopper photo + garments and decodes the image', async () => {
  const fetchImpl = mockFetch(() => ({
    json: { candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: output.toString('base64') } }] } }] },
  }));
  const gemini = createGeminiProvider({ apiKey: 'k', model: 'gemini-test', fetchImpl });
  const img = await gemini.tryOn({ person, garments: [garment], pose: 'walk' });
  assert.ok(img.buf.equals(output));

  const [{ url, init, body }] = fetchImpl.calls;
  assert.match(url, /models\/gemini-test:generateContent$/);
  assert.equal(init.headers['x-goog-api-key'], 'k');
  const parts = body.contents[0].parts;
  assert.equal(parts.length, 3);
  assert.match(parts[0].text, /Do not slim/);
  assert.match(parts[0].text, /"Blue shirt" by Acme/);
  assert.match(parts[0].text, /walking/);
  assert.equal(parts[1].inlineData.data, person.buf.toString('base64'));
  assert.equal(body.generationConfig.imageConfig.aspectRatio, '3:4');
});

test('Gemini: safety blocks and API errors become readable messages', async () => {
  const blocked = createGeminiProvider({
    apiKey: 'k',
    model: 'm',
    fetchImpl: mockFetch(() => ({ json: { promptFeedback: { blockReason: 'SAFETY' } } })),
  });
  await assert.rejects(blocked.tryOn({ person, garments: [garment], pose: 'original' }), /safety/);

  const failing = createGeminiProvider({
    apiKey: 'bad',
    model: 'm',
    fetchImpl: mockFetch(() => ({ status: 400, json: { error: { message: 'API key not valid' } } })),
  });
  await assert.rejects(failing.tryOn({ person, garments: [garment], pose: 'original' }), /Gemini error 400: API key not valid/);
});

test('FASHN: starts a run, polls status, chains garments', async () => {
  let runs = 0;
  const fetchImpl = mockFetch((url) => {
    if (url.endsWith('/run')) return { json: { id: `job${++runs}` } };
    if (url.includes('/status/')) return { json: { status: 'completed', output: [`data:image/png;base64,${output.toString('base64')}`] } };
    throw new Error(`unexpected ${url}`);
  });
  const fashn = createFashnProvider({ apiKey: 'k', model: 'tryon-v1.6', fetchImpl, pollMs: 1 });
  const img = await fashn.tryOn({ person, garments: [garment, garment] });
  assert.ok(img.buf.equals(output));
  const runCalls = fetchImpl.calls.filter((c) => c.url.endsWith('/run'));
  assert.equal(runCalls.length, 2);
  assert.equal(runCalls[0].body.model_name, 'tryon-v1.6');
  assert.equal(runCalls[0].init.headers.Authorization, 'Bearer k');
  assert.equal(runCalls[1].body.inputs.model_image, `data:image/png;base64,${output.toString('base64')}`, 'second garment goes on the first result');
});

test('FASHN: failures are reported', async () => {
  const fetchImpl = mockFetch((url) =>
    url.endsWith('/run') ? { json: { id: 'x' } } : { json: { status: 'failed', error: { name: 'ImageLoadError', message: 'bad garment image' } } },
  );
  const fashn = createFashnProvider({ apiKey: 'k', model: 'm', fetchImpl, pollMs: 1 });
  await assert.rejects(fashn.tryOn({ person, garments: [garment] }), /bad garment image/);
});

test('provider selection: FASHN gets Gemini as poser when both keys exist', () => {
  const both = createProviders({ provider: 'fashn', fashnKey: 'f', geminiKey: 'g', geminiModel: 'm', fashnModel: 'n' });
  assert.equal(both.main.name, 'fashn');
  assert.equal(both.poser.name, 'gemini');
  const demo = createProviders({ provider: 'demo' });
  assert.equal(demo.poser, null);
  assert.throws(() => createProviders({ provider: 'gemini', geminiKey: '' }), /GEMINI_API_KEY/);
});

test('end to end with a mocked FASHN key: extra poses fail clearly without a Gemini key', async () => {
  const fetchImpl = mockFetch((url) => {
    if (url.endsWith('/run')) return { json: { id: 'job' } };
    if (url.includes('/status/')) return { json: { status: 'completed', output: [`data:image/png;base64,${output.toString('base64')}`] } };
    return { bytes: makePng(10, 10) };
  });
  const app = await startCamerino({ CAMERINO_PROVIDER: 'fashn', FASHN_API_KEY: 'k' }, { fetchImpl });
  try {
    await app.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true });
    const item = await app.api('POST', '/api/items', { imageUrl: 'http://shop.test/a.png', title: 'Coat' });
    assert.equal(item.status, 201);
    const t = await app.api('POST', '/api/tryons', { itemIds: [item.body.id], poses: ['original', 'turn'] });
    const done = await waitFor(async () => {
      const r = (await app.api('GET', `/api/tryons/${t.body.id}`)).body;
      return ['done', 'partial', 'error'].includes(r.status) ? r : null;
    }, { timeout: 15000 });
    assert.equal(done.status, 'partial');
    assert.equal(done.aiGenerated, true);
    assert.equal(done.results[0].mime, 'image/png');
    assert.match(done.results[1].error, /GEMINI_API_KEY/);
  } finally {
    await app.close();
  }
});
