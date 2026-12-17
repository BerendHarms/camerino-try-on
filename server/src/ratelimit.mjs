// A small in-memory sliding-window limiter. It is per process, which is fine
// while the server runs as a single machine.
export function createLimiter({ max, windowMs }) {
  const hits = new Map();
  return {
    // Returns true when the call is allowed, and records it.
    take(key) {
      const now = Date.now();
      const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
      return true;
    },
  };
}
