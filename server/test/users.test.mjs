import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { pngDataUrl, startCamerino, waitFor } from './helpers.mjs';

let app;
const admin = { token: 'admin-secret' };

before(async () => {
  app = await startCamerino({ CAMERINO_ADMIN_TOKEN: 'admin-secret', CAMERINO_USER_DAILY_IMAGES: '3' });
});

after(() => app.close());

async function invite(name) {
  const res = await app.api('POST', '/admin/users', { name }, admin);
  assert.equal(res.status, 201);
  return res.body.token;
}

async function setUp(token) {
  const photo = await app.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true }, { token });
  assert.equal(photo.status, 201);
  const item = await app.api('POST', '/api/items', { imageData: pngDataUrl(40, 40), title: 'Wool jacket' }, { token });
  assert.equal(item.status, 201);
  return item.body.id;
}

test('admin routes need the admin token, and are off without one', async () => {
  assert.equal((await app.api('POST', '/admin/users', { name: 'A' }, { token: 'wrong' })).status, 401);
  assert.equal((await app.api('POST', '/admin/users', { name: 'A' }, { token: 'test-token' })).status, 401, 'the owner token is not an admin token');
  assert.equal((await app.api('POST', '/admin/users', {}, admin)).status, 400);
  const off = await startCamerino();
  assert.equal((await off.api('POST', '/admin/users', { name: 'A' }, admin)).status, 401);
  await off.close();
});

test('an invited user gets their own token and private data', async () => {
  const anna = await invite('Anna');
  const bob = await invite('Bob');
  assert.equal((await app.api('GET', '/api/me', null, { token: anna })).status, 200);

  await setUp(anna);
  const annaPhotos = (await app.api('GET', '/api/photos', null, { token: anna })).body;
  const bobPhotos = (await app.api('GET', '/api/photos', null, { token: bob })).body;
  const ownerPhotos = (await app.api('GET', '/api/photos')).body;
  assert.equal(annaPhotos.length, 1);
  assert.equal(bobPhotos.length, 0);
  assert.equal(ownerPhotos.length, 0);

  const other = await app.api('GET', annaPhotos[0].imagePath, null, { token: bob });
  assert.equal(other.status, 404, "Bob cannot read Anna's photo");
});

test('tokens are stored as hashes only', async () => {
  const token = await invite('Carol');
  const fs = await import('node:fs');
  const raw = fs.readFileSync(`${app.dataDir}/users.json`, 'utf8');
  assert.ok(!raw.includes(token));
  assert.equal((await app.api('GET', '/admin/users', null, admin)).body.some((u) => u.name === 'Carol'), true);
});

test('the daily limit counts images, and deleting does not give them back', async () => {
  const token = await invite('Dave');
  const itemId = await setUp(token);
  const t1 = await app.api('POST', '/api/tryons', { itemIds: [itemId], poses: ['original', 'turn'] }, { token });
  assert.equal(t1.status, 201);
  const me = (await app.api('GET', '/api/me', null, { token })).body;
  assert.deepEqual(me.quota, { dailyImages: 3, left: 1 });

  await waitFor(async () => (await app.api('GET', `/api/tryons/${t1.body.id}`, null, { token })).body.status !== 'running');
  await app.api('DELETE', `/api/tryons/${t1.body.id}`, null, { token });
  await app.api('DELETE', '/api/me', null, { token });
  assert.equal((await app.api('GET', '/api/me', null, { token })).body.quota.left, 1, 'deleting data does not reset the limit');

  const itemId2 = await setUp(token);
  const tooMany = await app.api('POST', '/api/tryons', { itemIds: [itemId2], poses: ['original', 'turn'] }, { token });
  assert.equal(tooMany.status, 429);
  assert.match(tooMany.body.error, /Daily limit/);
  assert.equal((await app.api('POST', '/api/tryons', { itemIds: [itemId2], poses: ['original'] }, { token })).status, 201);
});

test('the owner has no limit', async () => {
  assert.equal((await app.api('GET', '/api/me')).body.quota, null);
});

test('share links work for any user, and revoking wipes the user', async () => {
  const token = await invite('Erin');
  const itemId = await setUp(token);
  const t = await app.api('POST', '/api/tryons', { itemIds: [itemId], poses: ['original'] }, { token });
  await waitFor(async () => (await app.api('GET', `/api/tryons/${t.body.id}`, null, { token })).body.status === 'done');
  const page = await app.api('GET', new URL(t.body.shareUrl).pathname, null, { token: null });
  assert.equal(page.status, 200);

  const users = (await app.api('GET', '/admin/users', null, admin)).body;
  const erin = users.find((u) => u.name === 'Erin');
  assert.equal((await app.api('DELETE', `/admin/users/${erin.id}`, null, admin)).status, 200);
  assert.equal((await app.api('GET', '/api/me', null, { token })).status, 401);
  assert.equal((await app.api('GET', new URL(t.body.shareUrl).pathname, null, { token: null })).status, 404);
});

test('a user has a daily upload limit that deleting does not reset; the owner has none', async (t) => {
  const small = await startCamerino({ CAMERINO_ADMIN_TOKEN: 'admin-secret', CAMERINO_USER_DAILY_UPLOADS: '2' });
  t.after(() => small.close());
  const token = (await small.api('POST', '/admin/users', { name: 'Dora' }, admin)).body.token;
  const add = (auth) => small.api('POST', '/api/items', { imageData: pngDataUrl(40, 40), title: 'Wool jacket' }, auth);
  const first = await add({ token });
  assert.equal(first.status, 201);
  assert.equal((await add({ token })).status, 201);
  await small.api('DELETE', `/api/items/${first.body.id}`, null, { token });
  const third = await add({ token });
  assert.equal(third.status, 429);
  assert.match(third.body.error, /up to 2 photos and items per day/);
  for (let i = 0; i < 3; i++) assert.equal((await add()).status, 201);
});
