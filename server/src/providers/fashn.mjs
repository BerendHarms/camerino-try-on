import { decodeDataUrl, imageFromBuffer, toDataUrl } from '../images.mjs';

const API = 'https://api.fashn.ai/v1';

// FASHN is a dedicated try-on model: very faithful garments, one garment and
// the original pose per call. Outfits are built by chaining calls; other poses
// need a second provider that can re-pose (Gemini).
export function createFashnProvider({ apiKey, model, fetchImpl = fetch, pollMs = 2000, timeoutMs = 180_000 }) {
  if (!apiKey) throw new Error('FASHN_API_KEY is not set');
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };

  async function runOne(person, garment) {
    const res = await fetchImpl(`${API}/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model_name: model,
        inputs: {
          model_image: toDataUrl(person),
          garment_image: toDataUrl(garment),
          category: 'auto',
          output_format: 'png',
          return_base64: true,
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const started = await res.json().catch(() => ({}));
    if (!res.ok || !started.id) {
      throw new Error(`FASHN error ${res.status}: ${started.error?.message || started.error || 'could not start'}`);
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollMs));
      const statusRes = await fetchImpl(`${API}/status/${started.id}`, { headers, signal: AbortSignal.timeout(30_000) });
      const status = await statusRes.json().catch(() => ({}));
      if (status.status === 'completed') {
        const out = status.output?.[0];
        if (!out) throw new Error('FASHN returned no image');
        if (out.startsWith('data:')) return decodeDataUrl(out);
        const img = await fetchImpl(out, { signal: AbortSignal.timeout(30_000) });
        return imageFromBuffer(Buffer.from(await img.arrayBuffer()));
      }
      if (status.status === 'failed' || status.error) {
        throw new Error(`FASHN failed: ${status.error?.message || status.error?.name || 'unknown error'}`);
      }
    }
    throw new Error('FASHN timed out');
  }

  return {
    name: 'fashn',
    label: `FASHN (${model})`,
    capabilities: { poses: false, maxGarments: 3 },
    async tryOn({ person, garments }) {
      let current = person;
      for (const garment of garments) current = await runOne(current, garment);
      return current;
    },
  };
}
