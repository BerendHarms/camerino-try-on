import crypto from 'node:crypto';
import { decodeDataUrl } from './images.mjs';
import { createMcpHandler } from './mcp.mjs';
import { privacyPage, termsPage } from './legal.mjs';
import { homePage, sharePage } from './pages.mjs';
import { createLimiter } from './ratelimit.mjs';
import { UserError } from './service.mjs';

const MAX_BODY_BYTES = 25 * 1024 * 1024;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Max-Age': '600',
};

function send(res, status, body, headers = {}) {
  const isBuffer = Buffer.isBuffer(body);
  const payload = body === undefined ? '' : isBuffer || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...CORS_HEADERS,
    'X-Content-Type-Options': 'nosniff',
    ...(body !== undefined && !isBuffer && typeof body !== 'string' ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    ...headers,
  });
  res.end(payload);
}

function sendImage(res, { mime, buf }) {
  send(res, 200, buf, {
    'Content-Type': mime,
    'Cache-Control': 'private, max-age=3600',
    // SVG demo images must never run scripts.
    'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
  });
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new UserError('Request too large', 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UserError('Body must be JSON');
  }
}

function tokenMatches(given, expected) {
  if (!given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createApp({ config, users }) {
  // Brute-force and sign-up flood protection. Fly sets fly-client-ip.
  const loginByIp = createLimiter({ max: 20, windowMs: 15 * 60_000 });
  const loginByEmail = createLimiter({ max: 8, windowMs: 15 * 60_000 });
  const signupByIp = createLimiter({ max: config.signupsPerHour, windowMs: 60 * 60_000 });
  const clientIp = (req) => String(req.headers['fly-client-ip'] || req.socket.remoteAddress || 'unknown');
  const tooMany = () => new UserError('Too many attempts. Wait a few minutes and try again.', 429);

  // One MCP handler per user, created when first needed.
  const mcpHandlers = new Map();
  const mcpFor = (entry) => {
    if (!mcpHandlers.has(entry.id)) mcpHandlers.set(entry.id, createMcpHandler({ service: entry.service }));
    return mcpHandlers.get(entry.id);
  };

  const routes = [
    ['GET', /^\/api\/me$/, (_req, _p, service, entry) => ({ ...service.status(), account: entry.email ? { email: entry.email } : null })],
    ['DELETE', /^\/api\/me$/, (_req, _p, service) => service.deleteAll()],
    ['GET', /^\/api\/photos$/, (_req, _p, service) => service.listPhotos()],
    [
      'POST',
      /^\/api\/photos$/,
      async (req, _p, service) => {
        const body = await readJson(req);
        if (body.imageUrl) return service.addPhotoFromUrl({ url: body.imageUrl, label: body.label, isMe: body.isMe, isAdult: body.isAdult });
        let image;
        try {
          image = decodeDataUrl(body.image);
        } catch (e) {
          throw new UserError(e.message);
        }
        return service.addPhoto({ image, label: body.label, isMe: body.isMe, isAdult: body.isAdult, source: body.source || 'upload' });
      },
    ],
    ['POST', /^\/api\/photos\/([\w-]+)\/primary$/, (_req, [id], service) => service.setPrimaryPhoto(id)],
    ['DELETE', /^\/api\/photos\/([\w-]+)$/, (_req, [id], service) => service.deletePhoto(id)],
    ['GET', /^\/api\/photos\/([\w-]+)\/image$/, (_req, [id], service) => ({ image: service.photoImage(id) })],
    ['GET', /^\/api\/items$/, (_req, _p, service) => service.listItems()],
    [
      'POST',
      /^\/api\/items$/,
      async (req, _p, service) => {
        const body = await readJson(req);
        if (!body.imageUrl && !body.imageData && body.pageUrl) return service.addItemFromPage(body.pageUrl);
        return service.addItem(body);
      },
    ],
    ['DELETE', /^\/api\/items\/([\w-]+)$/, (_req, [id], service) => service.deleteItem(id)],
    ['GET', /^\/api\/items\/([\w-]+)\/image$/, (_req, [id], service) => ({ image: service.itemImage(id) })],
    ['GET', /^\/api\/tryons$/, (_req, _p, service) => service.listTryons()],
    ['POST', /^\/api\/tryons$/, async (req, _p, service) => service.createTryon(await readJson(req))],
    ['GET', /^\/api\/tryons\/([\w-]+)$/, (_req, [id], service) => service.getTryon(id)],
    ['DELETE', /^\/api\/tryons\/([\w-]+)$/, (_req, [id], service) => service.deleteTryon(id)],
    ['GET', /^\/api\/tryons\/([\w-]+)\/images\/(\d+)$/, (_req, [id, n], service) => ({ image: service.tryonImage(id, n) })],
  ];

  async function handleMcp(req, res, entry) {
    const mcp = mcpFor(entry);
    if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' }, { Allow: 'POST' });
    const body = await readJson(req);
    const messages = Array.isArray(body) ? body : [body];
    const responses = (await Promise.all(messages.map((m) => mcp.handleMessage(m)))).filter(Boolean);
    if (!responses.length) return send(res, 202);
    return send(res, 200, Array.isArray(body) ? responses : responses[0]);
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'OPTIONS') return send(res, 204);

      if (url.pathname === '/' && req.method === 'GET') {
        return send(res, 200, homePage(users.owner.service.status(), config), { 'Content-Type': 'text/html; charset=utf-8' });
      }
      if ((url.pathname === '/privacy' || url.pathname === '/terms') && req.method === 'GET') {
        const html = url.pathname === '/privacy' ? privacyPage(config) : termsPage(config);
        return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
      }
      if (url.pathname === '/api/health') return send(res, 200, { ok: true, name: 'camerino' });

      // Share pages: /r/<id>/ shows the gallery, /r/<id>/<n> is one image.
      const share = /^\/r\/([\w-]+)(\/(\d+)?)?$/.exec(url.pathname);
      if (share && req.method === 'GET') {
        const { tryon, image } = users.findShared(share[1]);
        if (share[3] !== undefined) return sendImage(res, image(share[3]));
        // The gallery's relative image links ("0", "1") need the trailing slash.
        if (!share[2]) return send(res, 301, '', { Location: `${url.pathname}/` });
        return send(res, 200, sharePage(tryon), {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
      }

      // Opt-in, prototype-only connector address for claude.ai, which can't send
      // a bearer token without OAuth: the secret in the path is the only lock.
      const connector = /^\/mcp\/([\w-]+)$/.exec(url.pathname);
      if (connector && config.connectorKey && tokenMatches(connector[1], config.connectorKey)) {
        return await handleMcp(req, res, users.owner);
      }

      // Admin: invite and remove users. Needs CAMERINO_ADMIN_TOKEN.
      if (url.pathname === '/admin/users' || url.pathname.startsWith('/admin/users/')) {
        const given = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
        if (!config.adminToken || !tokenMatches(given, config.adminToken)) {
          return send(res, 401, { error: 'Missing or wrong admin token' }, { 'WWW-Authenticate': 'Bearer' });
        }
        if (url.pathname === '/admin/users' && req.method === 'GET') return send(res, 200, users.list());
        if (url.pathname === '/admin/users' && req.method === 'POST') {
          const body = await readJson(req);
          const user = users.create(body.name);
          return send(res, 201, { ...user, note: 'Save this token now. It cannot be shown again.' });
        }
        const del = /^\/admin\/users\/([\w-]+)$/.exec(url.pathname);
        if (del && req.method === 'DELETE') return send(res, 200, users.revoke(del[1]));
        return send(res, 404, { error: 'Not found' });
      }

      // Sign-up and sign-in need no token.
      if (url.pathname === '/api/auth/config' && req.method === 'GET') return send(res, 200, users.authConfig());
      if (url.pathname === '/api/auth/signup' && req.method === 'POST') {
        if (!signupByIp.take(clientIp(req))) throw tooMany();
        return send(res, 201, await users.signup(await readJson(req)));
      }
      if (url.pathname === '/api/auth/login' && req.method === 'POST') {
        const body = await readJson(req);
        if (!loginByIp.take(clientIp(req)) || !loginByEmail.take(String(body.email || '').trim().toLowerCase())) throw tooMany();
        return send(res, 200, await users.login(body));
      }

      const isApi = url.pathname.startsWith('/api/');
      const isMcp = url.pathname === '/mcp';
      if (!isApi && !isMcp) return send(res, 404, { error: 'Not found' });

      const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
      const entry = users.resolve(bearer);
      if (!entry) {
        return send(res, 401, { error: 'Missing or wrong token' }, { 'WWW-Authenticate': 'Bearer' });
      }

      if (isMcp) return await handleMcp(req, res, entry);

      if (url.pathname === '/api/auth/logout' && req.method === 'POST') return send(res, 200, users.logout(bearer));
      if (url.pathname === '/api/account' && req.method === 'DELETE') {
        if (entry.id === 'owner') throw new UserError('The owner account cannot be deleted here');
        return send(res, 200, users.revoke(entry.id));
      }

      for (const [method, pattern, handler] of routes) {
        const m = pattern.exec(url.pathname);
        if (!m || method !== req.method) continue;
        const result = await handler(req, m.slice(1), entry.service, entry);
        if (result?.image) return sendImage(res, result.image);
        return send(res, method === 'POST' && !/primary$/.test(url.pathname) ? 201 : 200, result);
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      const status = e instanceof UserError ? e.status : 500;
      if (status === 500) console.error(e);
      return send(res, status, { error: status === 500 ? 'Internal error' : e.message });
    }
  };
}
