import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createService, UserError } from './service.mjs';
import { newId, Store } from './store.mjs';

const scrypt = promisify(crypto.scrypt);
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SESSIONS = 10;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function checkPassword(password, stored) {
  const [, saltB64, keyB64] = String(stored || '').split('$');
  const salt = Buffer.from(saltB64 || '', 'base64');
  const expected = Buffer.from(keyB64 || '', 'base64');
  const key = await scrypt(password, salt, 64);
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

// Several people can share one server. Everyone has their own data folder
// (photos, items, try-ons) and a daily image limit. People sign up with an
// email and password, or an admin invites them with a token. The "owner" is
// the original single user: CAMERINO_TOKEN, data in the data folder itself,
// no limit. Tokens and passwords are stored only as hashes.
export function createUsers({ config, providers, fetchImpl }) {
  const registryPath = path.join(config.dataDir, 'users.json');
  const usersDir = path.join(config.dataDir, 'users');
  let registry = [];
  let usage = { date: '', images: 0 };
  try {
    const saved = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    registry = saved.users || [];
    if (saved.usage?.date) usage = saved.usage;
  } catch {
    // no accounts yet
  }

  const services = new Map();
  const saveRegistry = () => {
    const tmp = `${registryPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ users: registry, usage }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, registryPath);
  };

  // A cap on all invited and signed-up users together, so a flood of new
  // accounts cannot run up the AI bill. Zero means no cap.
  const today = () => new Date().toISOString().slice(0, 10);
  const globalUsage = {
    remaining: () => (config.globalDailyImages ? Math.max(0, config.globalDailyImages - (usage.date === today() ? usage.images : 0)) : null),
    add(n) {
      usage = { date: today(), images: (usage.date === today() ? usage.images : 0) + n };
      saveRegistry();
    },
  };

  function build(id, dataDir, { dailyImages, shared }) {
    const store = new Store(dataDir);
    const service = createService({ config, store, providers, fetchImpl, dailyImages, globalUsage: shared ? globalUsage : null });
    const entry = { id, store, service, email: registry.find((u) => u.id === id)?.email || null };
    services.set(id, entry);
    return entry;
  }

  const owner = build('owner', config.dataDir, { dailyImages: 0, shared: false });
  const ownerToken = Buffer.from(config.token);

  const entryFor = (id) => services.get(id) || build(id, path.join(usersDir, id), { dailyImages: config.userDailyImages, shared: true });

  const newSession = (user) => {
    const token = crypto.randomBytes(24).toString('base64url');
    user.sessions = [...(user.sessions || []), { hash: hash(token), createdAt: new Date().toISOString() }].slice(-MAX_SESSIONS);
    saveRegistry();
    return token;
  };

  function cleanCredentials(email, password) {
    const e = String(email || '').trim().toLowerCase();
    if (!EMAIL.test(e) || e.length > 254) throw new UserError('Enter a valid email address');
    if (typeof password !== 'string' || password.length < 8) throw new UserError('Use a password of at least 8 characters');
    if (password.length > 200) throw new UserError('That password is too long');
    return { email: e, password };
  }

  return {
    owner,
    authConfig: () => ({ signup: config.signup === 'open' ? 'open' : 'closed', needsCode: !!config.signupCode }),

    // Returns { id, service, email } for a bearer token, or null.
    resolve(token) {
      if (!token) return null;
      const given = Buffer.from(String(token));
      if (given.length === ownerToken.length && crypto.timingSafeEqual(given, ownerToken)) return owner;
      const h = hash(token);
      const user = registry.find((u) => u.tokenHash === h || u.sessions?.some((s) => s.hash === h));
      return user ? entryFor(user.id) : null;
    },

    async signup({ email, password, code, adult }) {
      if (config.signup !== 'open') throw new UserError('Sign-up is closed right now', 403);
      if (config.signupCode) {
        const a = Buffer.from(String(code || ''));
        const b = Buffer.from(config.signupCode);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new UserError('That invite code is not right', 403);
      }
      if (adult !== true) throw new UserError('You must confirm that you are 18 or older');
      const creds = cleanCredentials(email, password);
      if (registry.some((u) => u.email === creds.email)) throw new UserError('An account with this email already exists. Sign in instead.', 409);
      const user = {
        id: newId('u', 6),
        name: creds.email,
        email: creds.email,
        passwordHash: await hashPassword(creds.password),
        createdAt: new Date().toISOString(),
        sessions: [],
      };
      registry.push(user);
      return { token: newSession(user), email: user.email };
    },

    async login({ email, password }) {
      const e = String(email || '').trim().toLowerCase();
      const user = registry.find((u) => u.email === e && u.passwordHash);
      // Always do the same work, so the answer time does not reveal if the email exists.
      const ok = await checkPassword(String(password || ''), user?.passwordHash || 'scrypt$AAAA$AAAA');
      if (!user || !ok) throw new UserError('Wrong email or password', 401);
      return { token: newSession(user), email: user.email };
    },

    logout(token) {
      const h = hash(token);
      for (const u of registry) u.sessions = (u.sessions || []).filter((s) => s.hash !== h);
      saveRegistry();
      return { signedOut: true };
    },

    // Invite: an admin makes a user who has a token but no password.
    create(name) {
      const label = String(name || '').trim().slice(0, 80);
      if (!label) throw new UserError('A name is required');
      const token = crypto.randomBytes(24).toString('base64url');
      const user = { id: newId('u', 6), name: label, tokenHash: hash(token), createdAt: new Date().toISOString() };
      registry.push(user);
      saveRegistry();
      return { id: user.id, name: user.name, token };
    },
    list: () => registry.map(({ id, name, email, createdAt }) => ({ id, name, email: email || null, createdAt })),

    // Removes the user and wipes their photos, items and try-ons.
    revoke(id) {
      const idx = registry.findIndex((u) => u.id === id);
      if (idx === -1) throw new UserError('User not found', 404);
      registry.splice(idx, 1);
      saveRegistry();
      services.delete(id);
      fs.rmSync(path.join(usersDir, id), { recursive: true, force: true });
      return { deleted: id };
    },

    // Share links carry no user id, so look through every user.
    findShared(shareId) {
      for (const e of [owner, ...registry.map((u) => entryFor(u.id))]) {
        try {
          return e.service.shared(shareId);
        } catch (err) {
          if (!(err instanceof UserError) || err.status !== 404) throw err;
        }
      }
      throw new UserError('Not found', 404);
    },
  };
}
