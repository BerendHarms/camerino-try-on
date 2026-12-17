#!/usr/bin/env node
// Builds the zip for the Chrome Web Store from ../extension.
// The store build drops the localhost addresses that only developers need.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'camerino-pkg-'));
fs.cpSync(src, tmp, { recursive: true, filter: (f) => !f.endsWith('.DS_Store') });

// No host permissions are needed: the server allows cross-origin requests from the extension.
manifest.host_permissions = (manifest.host_permissions || []).filter((h) => !/localhost|127\.0\.0\.1/.test(h));
if (!manifest.host_permissions.length) delete manifest.host_permissions;
fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
const out = path.join(dist, `camerino-extension-${manifest.version}.zip`);
fs.rmSync(out, { force: true });
execFileSync('zip', ['-r', '-q', '-X', out, '.'], { cwd: tmp });
fs.rmSync(tmp, { recursive: true, force: true });

console.log(`Wrote ${path.relative(root, out)}`);
console.log('Permissions:', manifest.permissions.join(', '));
console.log('Hosts:', (manifest.host_permissions || ['none']).join(', '));
