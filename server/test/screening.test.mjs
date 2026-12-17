import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { pngDataUrl, startCamerino } from './helpers.mjs';

// Gemini is replaced by a function that answers with the verdict we choose.
let verdict = { nudeOrSexual: false, mayBeUnder18: false, intimateWear: false, showsPerson: true };
let mode = 'ok';
const calls = [];
const fetchImpl = async (url, init) => {
  calls.push(JSON.parse(init.body));
  if (mode === 'down') return new Response('{}', { status: 500 });
  if (mode === 'blocked') return new Response(JSON.stringify({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }), { status: 200 });
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(verdict) }] } }] }), { status: 200 });
};

const app = await startCamerino({ GEMINI_API_KEY: 'test-key' }, { fetchImpl });
after(() => app.close());

const addPhoto = () => app.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true });
const addItem = () => app.api('POST', '/api/items', { imageData: pngDataUrl(40, 40), title: 'Jacket' });
const reset = (over = {}) => {
  mode = 'ok';
  verdict = { nudeOrSexual: false, mayBeUnder18: false, intimateWear: false, showsPerson: true, ...over };
};

test('a normal photo and garment pass', async () => {
  reset();
  assert.equal((await addPhoto()).status, 201);
  assert.equal((await addItem()).status, 201);
  assert.match(calls[0].contents[0].parts[0].text, /virtual fitting room/);
  assert.equal(calls[0].contents[0].parts[1].inlineData.mimeType, 'image/png');
});

test('nude or sexual images are refused, for photos and garments', async () => {
  reset({ nudeOrSexual: true });
  const photo = await addPhoto();
  assert.equal(photo.status, 422);
  assert.match(photo.body.error, /nude or sexual/);
  assert.equal((await addItem()).status, 422);
  assert.equal((await app.api('GET', '/api/photos')).body.length, 1, 'the refused photo was not stored');
});

test('a person who may be under 18 is refused', async () => {
  reset({ mayBeUnder18: true });
  const res = await addPhoto();
  assert.equal(res.status, 422);
  assert.match(res.body.error, /under 18/);
});

test('underwear, lingerie and swimwear are refused', async () => {
  reset({ intimateWear: true });
  assert.equal((await addItem()).status, 422);
});

test('a photo with no person is refused, a garment without one is fine', async () => {
  reset({ showsPerson: false });
  assert.equal((await addPhoto()).status, 422);
  assert.equal((await addItem()).status, 201);
});

test('if the check cannot run, the upload is refused (fail closed)', async () => {
  reset();
  mode = 'down';
  const res = await addPhoto();
  assert.equal(res.status, 503);
  assert.match(res.body.error, /try again/);
  mode = 'blocked';
  assert.equal((await addPhoto()).status, 422, 'a model-side block counts as a refusal');
});

test('screening can be switched off, and is off without a Gemini key', async () => {
  const off = await startCamerino({ GEMINI_API_KEY: 'k', CAMERINO_SCREEN: 'off' }, { fetchImpl });
  const before = calls.length;
  assert.equal((await off.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true })).status, 201);
  await off.close();
  const demo = await startCamerino();
  assert.equal((await demo.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true })).status, 201);
  await demo.close();
  assert.equal(calls.length, before, 'no screening call was made');
});
