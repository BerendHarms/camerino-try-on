// Small client for the Camerino server API.
export class Api {
  constructor(baseUrl, token) {
    this.base = String(baseUrl || '').replace(/\/+$/, '');
    this.token = token;
  }

  get authHeaders() {
    return this.token ? { Authorization: `Bearer ${this.token}` } : {};
  }

  async request(method, path, body) {
    let res;
    try {
      res = await fetch(this.base + path, {
        method,
        headers: { ...this.authHeaders, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error(`Can't reach the Camerino server at ${this.base}. Is it running?`);
    }
    if (!res.ok) {
      let message = null;
      try {
        message = (await res.json()).error;
      } catch {
        // not JSON
      }
      // A signed-in request that is refused means the session ended (signed out elsewhere, or deleted).
      if (res.status === 401 && this.token) this.onUnauthorized?.();
      const err = new Error(message || `Server error ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  get(path) {
    return this.request('GET', path);
  }

  post(path, body = {}) {
    return this.request('POST', path, body);
  }

  del(path) {
    return this.request('DELETE', path);
  }

  // Images need the token, which <img src> can't send, so fetch them as blobs.
  async objectUrl(path) {
    const res = await fetch(this.base + path, { headers: this.authHeaders });
    if (!res.ok) throw new Error(`Image failed to load (${res.status})`);
    return URL.createObjectURL(await res.blob());
  }
}
