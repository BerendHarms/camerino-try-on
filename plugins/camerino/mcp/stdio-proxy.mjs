#!/usr/bin/env node
// Camerino MCP server for Claude Code (stdio). It forwards everything to the
// Camerino try-on server's /mcp endpoint and adds one tool that only makes
// sense locally: uploading a photo of yourself from a file on this computer.
// No dependencies, so the plugin works straight from its install folder.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MIME_BY_EXT = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const START_HINT = 'Start it with: cd fun/camerino/server && npm start';

const LOCAL_TOOL = {
  name: 'add_photo_from_file',
  description:
    'Add a photo of the user from an image file on this computer (JPEG, PNG or WebP), e.g. a full-body photo standing in their room. ' +
    'Only for photos of the user themselves: ask them to confirm it shows them and that they are 18 or older before calling.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path to the image file; ~ is expanded' },
      label: { type: 'string', description: 'Short label, e.g. "Full body, bedroom mirror"' },
      is_me: { type: 'boolean', description: 'The user confirmed the photo shows themselves' },
      is_adult: { type: 'boolean', description: 'The user confirmed they are 18 or older' },
    },
    required: ['path', 'is_me', 'is_adult'],
  },
};

const OFFLINE_TOOL = {
  name: 'status',
  description: 'Check whether the Camerino try-on server is running.',
  inputSchema: { type: 'object', properties: {} },
};

// Read on every call: the server may start (and write its config) after Claude Code.
function target() {
  const env = (v) => (v && !v.startsWith('${') ? v : null);
  const dataDir = env(process.env.CAMERINO_DATA_DIR) || path.join(os.homedir(), '.camerino');
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  } catch {
    // server never started on this machine
  }
  return {
    url: (env(process.env.CAMERINO_SERVER_URL) || saved.serverUrl || 'http://localhost:8787').replace(/\/+$/, ''),
    token: env(process.env.CAMERINO_TOKEN) || saved.token || '',
  };
}

class Offline extends Error {}

async function remote(message) {
  const { url, token } = target();
  let res;
  try {
    res = await fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new Offline(`The Camerino server is not reachable at ${url}. ${START_HINT}`);
  }
  if (res.status === 401) throw new Offline(`The Camerino server at ${url} rejected the token. Restart the server, or set CAMERINO_TOKEN.`);
  if (res.status === 202) return null;
  if (!res.ok) throw new Offline(`The Camerino server returned HTTP ${res.status}.`);
  return res.json();
}

async function addPhotoFromFile(args) {
  const file = path.resolve(String(args.path || '').replace(/^~(?=$|\/)/, os.homedir()));
  const mime = MIME_BY_EXT[path.extname(file).toLowerCase()];
  if (!mime) throw new Error('Use a .jpg, .jpeg, .png or .webp file.');
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error(`File not found: ${file}`);
  if (stat.size > 15 * 1024 * 1024) throw new Error('The photo is larger than 15 MB; export a smaller copy first.');

  const { url, token } = target();
  let res;
  try {
    res = await fetch(`${url}/api/photos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        image: `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`,
        label: args.label || path.basename(file),
        isMe: args.is_me,
        isAdult: args.is_adult,
        source: 'claude-code',
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new Error(`The Camerino server is not reachable at ${url}. ${START_HINT}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Upload failed (HTTP ${res.status})`);
  return body;
}

// ---- JSON-RPC over stdio -------------------------------------------------------

const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const result = (id, value) => write({ jsonrpc: '2.0', id, result: value });
const toolText = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });

// If the server was down when Claude asked for the tool list, tell Claude to
// ask again once it comes up.
let waitingForServer = null;
function watchForServer() {
  if (waitingForServer) return;
  waitingForServer = setInterval(async () => {
    try {
      const res = await fetch(`${target().url}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return;
      clearInterval(waitingForServer);
      waitingForServer = null;
      write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    } catch {
      // still down
    }
  }, 5000);
  waitingForServer.unref();
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;

  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    return result(id, {
      protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0],
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'camerino', version: '0.1.0' },
      instructions:
        'Camerino is a virtual fitting room. The user picks clothes in Chrome with the Camerino extension (list_items) and adds photos of themselves (add_photo_from_file). ' +
        'try_on renders the picks on their photo in their own room. Results are AI-generated illustrations, not a guarantee of fit or size. Always share the result link.',
    });
  }
  if (method === 'ping') return result(id, {});
  if (!isRequest) {
    remote(msg).catch(() => {});
    return;
  }

  if (method === 'tools/list') {
    try {
      const res = await remote(msg);
      return write({ ...res, result: { ...res.result, tools: [...(res.result?.tools || []), LOCAL_TOOL] } });
    } catch {
      watchForServer();
      return result(id, { tools: [OFFLINE_TOOL, LOCAL_TOOL] });
    }
  }

  if (method === 'tools/call' && params?.name === LOCAL_TOOL.name) {
    try {
      const photo = await addPhotoFromFile(params.arguments || {});
      return result(id, toolText(`Photo added: ${JSON.stringify(photo, null, 2)}`));
    } catch (e) {
      return result(id, toolText(e.message, true));
    }
  }

  try {
    const res = await remote(msg);
    if (res) write(res);
  } catch (e) {
    if (method === 'tools/call') return result(id, toolText(e.message, true));
    write({ jsonrpc: '2.0', id, error: { code: -32000, message: e.message } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  handle(msg).catch((e) => process.stderr.write(`camerino: ${e.stack || e}\n`));
});
rl.on('close', () => process.exit(0));
