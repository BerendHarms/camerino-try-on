import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { pngDataUrl, startCamerino, startFixtureStore } from './helpers.mjs';

let shop;
let app;
let nextId = 1;

async function rpc(method, params, { path = '/mcp', token = 'test-token' } = {}) {
  const res = await fetch(app.base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  return { status: res.status, body: res.status === 202 ? null : await res.json() };
}

const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).body.result;

before(async () => {
  shop = await startFixtureStore();
  app = await startCamerino({ CAMERINO_ENABLE_CONNECTOR_URL: '1' });
});

after(async () => {
  await app.close();
  await shop.close();
});

test('initialize negotiates a protocol version and lists tools', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal(init.body.result.serverInfo.name, 'camerino');
  const future = await rpc('initialize', { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(future.body.result.protocolVersion, '2025-11-25');

  const tools = (await rpc('tools/list')).body.result.tools.map((t) => t.name);
  assert.deepEqual(tools.sort(), ['add_item', 'add_photo_from_url', 'list_items', 'list_photos', 'list_tryons', 'remove_item', 'status', 'try_on']);
});

test('notifications get 202, batches get arrays, unknown methods get errors', async () => {
  const note = await fetch(`${app.base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });
  assert.equal(note.status, 202);

  const batch = await fetch(`${app.base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
    body: JSON.stringify([
      { jsonrpc: '2.0', id: 'a', method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ]),
  });
  assert.deepEqual(await batch.json(), [{ jsonrpc: '2.0', id: 'a', result: {} }]);

  assert.equal((await rpc('does/not/exist')).body.error.code, -32601);
  assert.equal((await fetch(`${app.base}/mcp`, { headers: { Authorization: 'Bearer test-token' } })).status, 405);
  assert.equal((await rpc('ping', {}, { token: null })).status, 401);
});

test('the opt-in connector URL works without a bearer token, and only with the right key', async () => {
  const ok = await rpc('ping', {}, { path: `/mcp/${app.config.connectorKey}`, token: null });
  assert.equal(ok.status, 200);
  const bad = await rpc('ping', {}, { path: '/mcp/not-the-key', token: null });
  assert.equal(bad.status, 404);
});

test('tools: add item, try on, list results', async () => {
  const noPhoto = await call('try_on');
  assert.equal(noPhoto.isError, true);
  assert.match(noPhoto.content[0].text, /photo of yourself/);

  const refused = await call('add_photo_from_url', { url: `${shop.base}/img/jacket.png`, is_me: false, is_adult: true });
  assert.equal(refused.isError, true);

  await app.api('POST', '/api/photos', { image: pngDataUrl(30, 40), isMe: true, isAdult: true });
  const added = await call('add_item', { page_url: `${shop.base}/p/jacket` });
  assert.equal(added.isError, undefined);
  const item = JSON.parse(added.content[0].text);
  assert.equal(item.title, 'Wool Jacket');

  const items = JSON.parse((await call('list_items')).content[0].text);
  assert.equal(items.length, 1);

  const result = await call('try_on', { poses: ['original', 'turn'] });
  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /done/);
  assert.match(result.content[0].text, /DEMO mode/);
  assert.match(result.content[0].text, /\/r\/s_[\w-]+\//);
  assert.equal(result.content.length, 1, 'demo SVGs are not sent as inline images');

  const listed = await call('list_tryons');
  assert.match(listed.content[0].text, /Wool Jacket/);
  const status = JSON.parse((await call('status')).content[0].text);
  assert.equal(status.counts.tryons, 1);

  const unknown = await call('nope');
  assert.equal(unknown.isError, true);
});
