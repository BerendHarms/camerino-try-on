import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Everything is configured through environment variables so the same server
// runs on a laptop (defaults) or on a host behind HTTPS (CAMERINO_PUBLIC_URL).
export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.CAMERINO_DATA_DIR || path.join(os.homedir(), '.camerino'));
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const configPath = path.join(dataDir, 'config.json');
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    // first run
  }

  const port = Number(env.PORT || env.CAMERINO_PORT || 8787);
  const host = env.CAMERINO_HOST || '127.0.0.1';
  const token = env.CAMERINO_TOKEN || saved.token || crypto.randomBytes(24).toString('base64url');
  const publicUrl = (env.CAMERINO_PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, '');

  const connectorKey =
    env.CAMERINO_ENABLE_CONNECTOR_URL === '1'
      ? saved.connectorKey || crypto.randomBytes(24).toString('base64url')
      : null;

  // The Claude Code plugin reads this file to find the server without extra setup.
  fs.writeFileSync(
    configPath,
    JSON.stringify({ ...saved, token, serverUrl: publicUrl, ...(connectorKey ? { connectorKey } : {}) }, null, 2),
    { mode: 0o600 },
  );

  const geminiKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '';
  const fashnKey = env.FASHN_API_KEY || '';
  let provider = (env.CAMERINO_PROVIDER || 'auto').toLowerCase();
  if (provider === 'auto') provider = geminiKey ? 'gemini' : fashnKey ? 'fashn' : 'demo';

  return {
    dataDir,
    configPath,
    port,
    host,
    token,
    connectorKey,
    publicUrl,
    provider,
    geminiKey,
    geminiModel: env.CAMERINO_GEMINI_MODEL || 'gemini-2.5-flash-image',
    // Automatic check of uploaded images (nudity, minors, intimate wear). 'auto' = on when there is a Gemini key.
    screen: (env.CAMERINO_SCREEN || 'auto').toLowerCase() === 'off' ? false : !!geminiKey,
    screenModel: env.CAMERINO_SCREEN_MODEL || 'gemini-2.5-flash',
    fashnKey,
    fashnModel: env.CAMERINO_FASHN_MODEL || 'tryon-v1.6',
    // Only for local testing: lets the server download images from localhost/private IPs.
    allowPrivateFetch: env.CAMERINO_ALLOW_PRIVATE_FETCH === '1',
    maxPhotos: Number(env.CAMERINO_MAX_PHOTOS || 6),
    // Invite other people: the admin token creates users at /admin/users.
    adminToken: env.CAMERINO_ADMIN_TOKEN || '',
    // Shown on /privacy and /terms.
    operatorName: env.CAMERINO_OPERATOR_NAME || '',
    contactEmail: env.CAMERINO_CONTACT_EMAIL || '',
    // Self-service accounts. Off unless CAMERINO_SIGNUP=open; add CAMERINO_SIGNUP_CODE for an invite-only beta.
    signup: (env.CAMERINO_SIGNUP || 'closed').toLowerCase(),
    signupsPerHour: Number(env.CAMERINO_SIGNUPS_PER_HOUR || 5), // per IP address
    signupCode: env.CAMERINO_SIGNUP_CODE || '',
    // Images per day for all non-owner users together (0 = no cap).
    globalDailyImages: Number(env.CAMERINO_GLOBAL_DAILY_IMAGES || 0),
    userDailyImages: Number(env.CAMERINO_USER_DAILY_IMAGES || 10),
    // Photos and items a user can add in 24 hours: each one is stored and is a paid image check.
    userDailyUploads: Number(env.CAMERINO_USER_DAILY_UPLOADS || 60),
  };
}
