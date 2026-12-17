import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makePng, startCamerino, startFixtureStore } from './helpers.mjs';

const PROXY = fileURLToPath(new URL('../../plugins/camerino/mcp/stdio-proxy.mjs', import.meta.url));

let shop;
let app;

// Talks newline-delimited JSON-RPC to the plugin's stdio server.
function startProxy(env) {
  const child = spawn(process.execPath, [PROXY], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  const notifications = [];
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else {
      notifications.push(msg);
    }
  });
  let id = 0;
  return {
    notifications,
    request(method, params) {
      const msgId = ++id;
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: msgId, method, params })}\n`);
      return new Promise((resolve) => pending.set(msgId, resolve));
    },
    notify(method) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
    },
    close: () => child.kill(),
  };
}

before(async () => {
  shop = await startFixtureStore();
  app = await startCamerino();
});

after(async () => {
  await app.close();
  await shop.close();
});

test('stdio proxy finds the server via its config file and adds the local photo tool', async () => {
  // The server wrote config.json (url + token) into its data dir.
  const saved = JSON.parse(fs.readFileSync(path.join(app.dataDir, 'config.json'), 'utf8'));
  assert.equal(saved.token, 'test-token');
  fs.writeFileSync(path.join(app.dataDir, 'config.json'), JSON.stringify({ ...saved, serverUrl: app.base }));

  const proxy = startProxy({ CAMERINO_DATA_DIR: app.dataDir, CAMERINO_SERVER_URL: '', CAMERINO_TOKEN: '' });
  try {
    const init = await proxy.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal(init.result.capabilities.tools.listChanged, true);
    proxy.notify('notifications/initialized');

    const { result } = await proxy.request('tools/list', {});
    const names = result.tools.map((t) => t.name);
    assert.ok(names.includes('try_on'));
    assert.ok(names.includes('add_photo_from_file'));

    const photoPath = path.join(os.tmpdir(), `camerino-me-${process.pid}.png`);
    fs.writeFileSync(photoPath, makePng(30, 40));
    const refused = await proxy.request('tools/call', { name: 'add_photo_from_file', arguments: { path: photoPath, is_me: true, is_adult: false } });
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /18 or older/);

    const added = await proxy.request('tools/call', { name: 'add_photo_from_file', arguments: { path: photoPath, label: 'Me', is_me: true, is_adult: true } });
    assert.equal(added.result.isError, undefined);
    assert.match(added.result.content[0].text, /Photo added/);

    const badExt = await proxy.request('tools/call', { name: 'add_photo_from_file', arguments: { path: '/etc/hosts', is_me: true, is_adult: true } });
    assert.equal(badExt.result.isError, true);

    await proxy.request('tools/call', { name: 'add_item', arguments: { page_url: `${shop.base}/p/jacket` } });
    const tryon = await proxy.request('tools/call', { name: 'try_on', arguments: {} });
    assert.match(tryon.result.content[0].text, /Try-on tr_[\w-]+: done/);
    fs.rmSync(photoPath, { force: true });
  } finally {
    proxy.close();
  }
});

test('stdio proxy still starts when the server is down and explains how to start it', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'camerino-none-'));
  const proxy = startProxy({ CAMERINO_DATA_DIR: empty, CAMERINO_SERVER_URL: 'http://127.0.0.1:9', CAMERINO_TOKEN: 'x' });
  try {
    const init = await proxy.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'camerino');
    const { result } = await proxy.request('tools/list', {});
    assert.deepEqual(result.tools.map((t) => t.name), ['status', 'add_photo_from_file']);
    const status = await proxy.request('tools/call', { name: 'status', arguments: {} });
    assert.equal(status.result.isError, true);
    assert.match(status.result.content[0].text, /npm start/);
  } finally {
    proxy.close();
    fs.rmSync(empty, { recursive: true, force: true });
  }
});
