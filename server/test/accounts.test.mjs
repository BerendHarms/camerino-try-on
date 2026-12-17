import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { pngDataUrl, startCamerino, waitFor } from './helpers.mjs';

let app;
const none = { token: null };

before(async () => {
  app = await startCamerino({ CAMERINO_SIGNUP: 'open', CAMERINO_SIGNUP_CODE: 'friends', CAMERINO_GLOBAL_DAILY_IMAGES: '2', CAMERINO_SIGNUPS_PER_HOUR: '100' });
});

after(() => app.close());

const signup = (over = {}) =>
  app.api('POST', '/api/auth/signup', { email: 'anna@example.com', password: 'correct horse', code: 'friends', adult: true, ...over }, none);

test('sign-up is closed unless the server turns it on', async () => {
  const closed = await startCamerino();
  assert.deepEqual((await closed.api('GET', '/api/auth/config', null, none)).body, { signup: 'closed', needsCode: false });
  const res = await closed.api('POST', '/api/auth/signup', { email: 'a@b.co', password: 'longenough', adult: true }, none);
  assert.equal(res.status, 403);
  await closed.close();
  assert.deepEqual((await app.api('GET', '/api/auth/config', null, none)).body, { signup: 'open', needsCode: true });
});

test('sign-up checks the invite code, age, email and password', async () => {
  assert.equal((await signup({ code: 'nope' })).status, 403);
  assert.equal((await signup({ adult: false })).status, 400);
  assert.equal((await signup({ email: 'not-an-email' })).status, 400);
  assert.equal((await signup({ password: 'short' })).status, 400);
});

test('a new account can use the API, and sees its email', async () => {
  const res = await signup();
  assert.equal(res.status, 201);
  const me = await app.api('GET', '/api/me', null, { token: res.body.token });
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.account, { email: 'anna@example.com' });
  assert.deepEqual(me.body.quota, { dailyImages: 10, left: 10 });
  assert.equal((await signup()).status, 409, 'the same email cannot sign up twice');
  assert.equal((await signup({ email: 'ANNA@example.com ' })).status, 409, 'email is case and space insensitive');
});

test('the password is stored hashed', async () => {
  const fs = await import('node:fs');
  const raw = fs.readFileSync(`${app.dataDir}/users.json`, 'utf8');
  assert.ok(!raw.includes('correct horse'));
  assert.match(raw, /scrypt\$/);
});

test('login works, a wrong password does not, and both unknown email and wrong password look the same', async () => {
  const ok = await app.api('POST', '/api/auth/login', { email: 'Anna@Example.com', password: 'correct horse' }, none);
  assert.equal(ok.status, 200);
  assert.equal((await app.api('GET', '/api/me', null, { token: ok.body.token })).status, 200);
  const wrong = await app.api('POST', '/api/auth/login', { email: 'anna@example.com', password: 'wrong horse' }, none);
  const unknown = await app.api('POST', '/api/auth/login', { email: 'nobody@example.com', password: 'wrong horse' }, none);
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
});

test('sign-out ends only that session', async () => {
  const login = () => app.api('POST', '/api/auth/login', { email: 'anna@example.com', password: 'correct horse' }, none);
  const a = (await login()).body.token;
  const b = (await login()).body.token;
  assert.equal((await app.api('POST', '/api/auth/logout', {}, { token: a })).status, 200);
  assert.equal((await app.api('GET', '/api/me', null, { token: a })).status, 401);
  assert.equal((await app.api('GET', '/api/me', null, { token: b })).status, 200);
});

test('repeated wrong passwords are throttled', async () => {
  let last;
  for (let i = 0; i < 10; i++) {
    last = await app.api('POST', '/api/auth/login', { email: 'victim@example.com', password: 'guess' + i }, none);
  }
  assert.equal(last.status, 429);
});

test('the global daily cap stops everyone, but not the owner', async () => {
  const token = (await signup({ email: 'bob@example.com' })).body.token;
  const photo = await app.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true }, { token });
  assert.equal(photo.status, 201);
  const item = (await app.api('POST', '/api/items', { imageData: pngDataUrl(40, 40), title: 'Jacket' }, { token })).body.id;
  const two = await app.api('POST', '/api/tryons', { itemIds: [item], poses: ['original', 'turn'] }, { token });
  assert.equal(two.status, 201);
  const more = await app.api('POST', '/api/tryons', { itemIds: [item], poses: ['original'] }, { token });
  assert.equal(more.status, 503);
  assert.match(more.body.error, /capacity/);
  await waitFor(async () => (await app.api('GET', `/api/tryons/${two.body.id}`, null, { token })).body.status !== 'running');
});

test('a user can delete their account and all its data', async () => {
  const token = (await signup({ email: 'carol@example.com' })).body.token;
  assert.equal((await app.api('DELETE', '/api/account', null, { token })).status, 200);
  assert.equal((await app.api('GET', '/api/me', null, { token })).status, 401);
  assert.equal((await app.api('POST', '/api/auth/login', { email: 'carol@example.com', password: 'correct horse' }, none)).status, 401);
  assert.equal((await app.api('DELETE', '/api/account')).status, 400, 'the owner account is not deleted this way');
});

test('sign-ups are throttled per address', async () => {
  const small = await startCamerino({ CAMERINO_SIGNUP: 'open', CAMERINO_SIGNUPS_PER_HOUR: '2' });
  const go = (n) => small.api('POST', '/api/auth/signup', { email: `u${n}@example.com`, password: 'longenough', adult: true }, none);
  assert.equal((await go(1)).status, 201);
  assert.equal((await go(2)).status, 201);
  assert.equal((await go(3)).status, 429);
  await small.close();
});
