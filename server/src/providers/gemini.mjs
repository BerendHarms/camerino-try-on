import { imageSize } from '../images.mjs';
import { closestAspectRatio, reposePrompt, tryOnPrompt } from './prompts.mjs';

// Google Gemini image models ("Nano Banana"): one call takes the shopper photo
// plus up to a few product images and returns an edited image. Multi-store
// outfits and pose changes come for free.
export function createGeminiProvider({ apiKey, model, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');

  async function generate(parts, size) {
    const aspectRatio = closestAspectRatio(size);
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}),
        },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Gemini error ${res.status}: ${data.error?.message || 'request failed'}`);
    }
    const candidate = data.candidates?.[0];
    const imagePart = candidate?.content?.parts?.find((p) => p.inlineData?.data || p.inline_data?.data);
    if (!imagePart) {
      const reason = data.promptFeedback?.blockReason || candidate?.finishReason;
      if (reason && /SAFETY|PROHIBITED|BLOCK|RECITATION/i.test(reason)) {
        throw new Error('The image model declined this request for safety reasons. Try a different photo or garment.');
      }
      const text = candidate?.content?.parts?.find((p) => p.text)?.text;
      throw new Error(`The image model returned no image${text ? `: ${text.slice(0, 200)}` : ''}`);
    }
    const inline = imagePart.inlineData || imagePart.inline_data;
    return { mime: inline.mimeType || inline.mime_type || 'image/png', buf: Buffer.from(inline.data, 'base64') };
  }

  const asPart = (img) => ({ inlineData: { mimeType: img.mime, data: img.buf.toString('base64') } });

  return {
    name: 'gemini',
    label: `Gemini (${model})`,
    capabilities: { poses: true, maxGarments: 3 },
    async tryOn({ person, garments, pose }) {
      return generate(
        [{ text: tryOnPrompt({ garments, pose }) }, asPart(person), ...garments.map(asPart)],
        imageSize(person.buf),
      );
    },
    async repose({ image, pose }) {
      return generate([{ text: reposePrompt({ pose }) }, asPart(image)], imageSize(image.buf));
    },
  };
}
