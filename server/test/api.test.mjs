import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { pngDataUrl, startCamerino, startFixtureStore, waitFor } from './helpers.mjs';

let shop;
let app;

before(async () => {
  shop = await startFixtureStore();
  app = await startCamerino();
});

after(async () => {
  await app.close();
  await shop.close();
});

test('API requires the token', async () => {
  assert.equal((await app.api('GET', '/api/me', null, { token: null })).status, 401);
  assert.equal((await app.api('GET', '/api/me', null, { token: 'wrong' })).status, 401);
  const res = await fetch(`${app.base}/api/photos?token=test-token`);
  assert.equal(res.status, 401, 'tokens in the query string are not accepted');
  assert.equal((await app.api('GET', '/api/health', null, { token: null })).status, 200);
});

test('CORS preflight is answered for the extension', async () => {
  const res = await fetch(`${app.base}/api/photos`, { method: 'OPTIONS' });
  assert.equal(res.status, 204);
  assert.match(res.headers.get('access-control-allow-headers'), /Authorization/);
});

test('photos need consent, are listed, and the first one is primary', async () => {
  const noConsent = await app.api('POST', '/api/photos', { image: pngDataUrl(30, 40) });
  assert.equal(noConsent.status, 400);
  assert.match(noConsent.body.error, /yourself/);

  const notImage = await app.api('POST', '/api/photos', {
    image: 'data:image/png;base64,' + Buffer.from('nope').toString('base64'),
    isMe: true,
    isAdult: true,
  });
  assert.equal(notImage.status, 400);

  const a = await app.api('POST', '/api/photos', { image: pngDataUrl(30, 40), label: 'Living room', isMe: true, isAdult: true });
  assert.equal(a.status, 201);
  assert.equal(a.body.primary, true);
  assert.equal(a.body.width, 30);
  const b = await app.api('POST', '/api/photos', { image: pngDataUrl(20, 20), isMe: true, isAdult: true });
  assert.equal(b.body.primary, false);

  const primary = await app.api('POST', `/api/photos/${b.body.id}/primary`);
  assert.equal(primary.status, 200);
  const list = await app.api('GET', '/api/photos');
  assert.equal(list.body.find((p) => p.id === b.body.id).primary, true);
  assert.equal(list.body.find((p) => p.id === a.body.id).primary, false);

  const img = await app.api('GET', a.body.imagePath, null, { raw: true });
  assert.equal(img.headers.get('content-type'), 'image/png');

  assert.equal((await app.api('DELETE', `/api/photos/${b.body.id}`)).status, 200);
  const after = await app.api('GET', '/api/photos');
  assert.equal(after.body.length, 1);
  assert.equal(after.body[0].primary, true, 'primary moves to a remaining photo');
});

test('items are added from an image URL or a product page, and unsafe ones are refused', async () => {
  const blocked = await app.api('POST', '/api/items', { imageUrl: `${shop.base}/img/jacket.png`, title: 'Lace bralette' });
  assert.equal(blocked.status, 422);
  assert.match(blocked.body.error, /underwear/);

  const missing = await app.api('POST', '/api/items', { imageUrl: `${shop.base}/img/missing.png`, title: 'Coat' });
  assert.equal(missing.status, 422);
  assert.match(missing.body.error, /HTTP 404/);

  const fromImage = await app.api('POST', '/api/items', {
    imageUrl: `${shop.base}/img/redirect`,
    pageUrl: `${shop.base}/p/jacket`,
    title: 'Wool Jacket',
    price: '129',
    currency: 'EUR',
  });
  assert.equal(fromImage.status, 201);
  assert.equal(fromImage.body.store, '127.0.0.1');

  const again = await app.api('POST', '/api/items', { imageUrl: `${shop.base}/img/redirect`, title: 'Wool Jacket' });
  assert.equal(again.body.id, fromImage.body.id, 'same image is not stored twice');

  const fromPage = await app.api('POST', '/api/items', { pageUrl: `${shop.base}/p/jacket` });
  assert.equal(fromPage.status, 201);
  assert.equal(fromPage.body.title, 'Wool Jacket');
  assert.equal(fromPage.body.brand, 'Acme');
  assert.equal(fromPage.body.price, '129.00');
  assert.equal(fromPage.body.imageUrl, `${shop.base}/img/jacket.png`);
});

test('a try-on renders every pose and is viewable on its share page', async () => {
  const items = (await app.api('GET', '/api/items')).body;
  const created = await app.api('POST', '/api/tryons', { itemIds: items.map((i) => i.id), poses: ['original', 'walk'] });
  assert.equal(created.status, 201);
  assert.ok(['queued', 'running'].includes(created.body.status));

  const done = await waitFor(async () => {
    const t = (await app.api('GET', `/api/tryons/${created.body.id}`)).body;
    return t.status === 'done' ? t : null;
  });
  assert.equal(done.results.length, 2);
  assert.equal(done.results[1].label, 'Walking');
  assert.equal(done.aiGenerated, false, 'demo output is not labelled as AI');

  const img = await app.api('GET', done.results[0].imagePath, null, { raw: true });
  assert.equal(img.headers.get('content-type'), 'image/svg+xml');
  assert.match(img.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await img.text(), /DEMO · not a real try-on/);

  const sharePath = new URL(done.shareUrl).pathname;
  const page = await fetch(app.base + sharePath);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Wool Jacket/);
  assert.match(html, /not whether it fits/);
  const shared = await fetch(`${app.base}${sharePath}0`);
  assert.equal(shared.headers.get('content-type'), 'image/svg+xml');
  const redirect = await fetch(app.base + sharePath.replace(/\/$/, ''), { redirect: 'manual' });
  assert.equal(redirect.status, 301);
});

test('try-on validation errors are explained', async () => {
  assert.match((await app.api('POST', '/api/tryons', { itemIds: ['it_nope'] })).body.error, /not found/);
  assert.match((await app.api('POST', '/api/tryons', { poses: ['moonwalk'] })).body.error, /Unknown pose/);
  const four = (await app.api('GET', '/api/items')).body.map((i) => i.id);
  while (four.length < 4) four.push(four[0]);
  assert.match((await app.api('POST', '/api/tryons', { itemIds: four })).body.error, /at most 3/);
});

test('deleting everything wipes photos, items and try-ons', async () => {
  assert.equal((await app.api('DELETE', '/api/me')).status, 200);
  const me = (await app.api('GET', '/api/me')).body;
  assert.deepEqual(me.counts, { photos: 0, items: 0, tryons: 0 });
  assert.match((await app.api('POST', '/api/tryons', {})).body.error, /photo of yourself/);
});

test('privacy and terms pages are public and show the operator, or flag that it is missing', async () => {
  for (const path of ['/privacy', '/terms']) {
    const res = await app.api('GET', path, null, { token: null });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.text, /\[operator name not set\]/);
  }
  const named = await startCamerino({ CAMERINO_OPERATOR_NAME: 'Acme <B.V.>', CAMERINO_CONTACT_EMAIL: 'privacy@acme.test' });
  const page = (await named.api('GET', '/privacy', null, { token: null })).text;
  assert.match(page, /Acme &lt;B\.V\.&gt;/, 'the operator name is escaped');
  assert.match(page, /mailto:privacy@acme\.test/);
  assert.ok(!/not set/.test(page));
  await named.close();
});

test('the home page shows the support contact when one is set', async () => {
  const named = await startCamerino({ CAMERINO_CONTACT_EMAIL: 'help@acme.test' });
  const page = (await named.api('GET', '/', null, { token: null })).text;
  assert.match(page, /mailto:help@acme\.test/);
  assert.match(page, /\/privacy/);
  await named.close();
});
