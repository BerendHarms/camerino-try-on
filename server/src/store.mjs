import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const KINDS = ['photos', 'items', 'tryons'];

export function newId(prefix, bytes = 9) {
  return `${prefix}_${crypto.randomBytes(bytes).toString('base64url')}`;
}

// A deliberately small JSON-file store: one user, one process, a few hundred
// records. Swap for a real database before anyone else uses the server.
export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dbPath = path.join(dataDir, 'db.json');
    this.filesDir = path.join(dataDir, 'files');
    fs.mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    this.db = { photos: [], items: [], tryons: [], usage: { date: '', images: 0 } };
    try {
      const loaded = JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      for (const kind of KINDS) this.db[kind] = Array.isArray(loaded[kind]) ? loaded[kind] : [];
      if (loaded.usage?.date) this.db.usage = loaded.usage;
    } catch {
      // first run
    }
  }

  save() {
    const tmp = `${this.dbPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.dbPath);
  }

  // Images requested today (UTC). Kept apart from try-on records so that
  // deleting a try-on or all data does not hand back the daily allowance.
  usageToday() {
    const today = new Date().toISOString().slice(0, 10);
    return this.db.usage.date === today ? this.db.usage.images : 0;
  }

  addUsage(n) {
    const today = new Date().toISOString().slice(0, 10);
    this.db.usage = { date: today, images: this.usageToday() + n };
    this.save();
  }

  list(kind) {
    return [...this.db[kind]].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  get(kind, id) {
    return this.db[kind].find((r) => r.id === id) || null;
  }

  find(kind, predicate) {
    return this.db[kind].find(predicate) || null;
  }

  insert(kind, record) {
    const rec = { createdAt: new Date().toISOString(), ...record };
    this.db[kind].push(rec);
    this.save();
    return rec;
  }

  update(kind, id, patch) {
    const rec = this.get(kind, id);
    if (!rec) return null;
    Object.assign(rec, typeof patch === 'function' ? patch(rec) : patch);
    this.save();
    return rec;
  }

  remove(kind, id) {
    const idx = this.db[kind].findIndex((r) => r.id === id);
    if (idx === -1) return null;
    const [rec] = this.db[kind].splice(idx, 1);
    this.save();
    return rec;
  }

  writeFile(subdir, name, buf) {
    const dir = path.join(this.filesDir, subdir);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, name), buf, { mode: 0o600 });
    return `${subdir}/${name}`;
  }

  readFile(rel) {
    return fs.readFileSync(this.resolve(rel));
  }

  deleteFile(rel) {
    if (!rel) return;
    fs.rmSync(this.resolve(rel), { force: true });
  }

  resolve(rel) {
    const full = path.resolve(this.filesDir, rel);
    if (!full.startsWith(this.filesDir + path.sep)) throw new Error('Invalid file path');
    return full;
  }

  clearAll() {
    fs.rmSync(this.filesDir, { recursive: true, force: true });
    fs.mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    this.db = { photos: [], items: [], tryons: [], usage: this.db.usage };
    this.save();
  }
}
