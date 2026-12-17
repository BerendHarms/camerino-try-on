// Looks at an uploaded image before it is stored or sent to the try-on model.
// Rule: no nude or sexual images, no one who may be under 18, and no
// underwear, lingerie or swimwear. This is the automatic layer behind the
// consent boxes, the keyword block list and the image model's own filters.
// A person who may be a minor is refused even when the model is unsure.

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    nudeOrSexual: { type: 'BOOLEAN' },
    mayBeUnder18: { type: 'BOOLEAN' },
    intimateWear: { type: 'BOOLEAN' },
    showsPerson: { type: 'BOOLEAN' },
  },
  required: ['nudeOrSexual', 'mayBeUnder18', 'intimateWear', 'showsPerson'],
};

const PROMPTS = {
  photo:
    'You are a safety checker for a virtual fitting room. Look at this image and answer with JSON only. ' +
    'nudeOrSexual: true if anyone is nude, partly nude, in underwear or swimwear, or the image is sexual. ' +
    'mayBeUnder18: true if anyone in the image looks or may look younger than 18. When unsure, say true. ' +
    'intimateWear: true if anyone wears underwear, lingerie or swimwear. ' +
    'showsPerson: true if a real person is clearly visible.',
  garment:
    'You are a safety checker for a virtual fitting room. This image shows a clothing product. Answer with JSON only. ' +
    'nudeOrSexual: true if anyone is nude or partly nude, or the image is sexual. ' +
    'mayBeUnder18: true if a person in the image looks or may look younger than 18. When unsure, say true. ' +
    'intimateWear: true if the product is underwear, lingerie or swimwear. ' +
    'showsPerson: true if a person is visible.',
};

const REFUSALS = {
  nude: 'This image cannot be used. Camerino does not accept nude or sexual images.',
  minor: 'This image cannot be used. Camerino is only for adults, and the image may show a person under 18.',
  intimate: 'Camerino does not try on underwear, lingerie or swimwear.',
  down: 'We could not check this image right now. Please try again in a minute.',
};

export function createGeminiScreener({ apiKey, model, fetchImpl = fetch }) {
  return {
    async screen(image, kind = 'photo') {
      let verdict;
      try {
        const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: PROMPTS[kind] }, { inlineData: { mimeType: image.mime, data: image.buf.toString('base64') } }] }],
            generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0 },
          }),
          signal: AbortSignal.timeout(30_000),
        });
        const data = await res.json().catch(() => ({}));
        // The model itself may refuse to look at an image: treat that as a refusal.
        if (data.promptFeedback?.blockReason) return { ok: false, reason: REFUSALS.nude };
        const text = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (!res.ok || !text) return { ok: false, unavailable: true, reason: REFUSALS.down };
        verdict = JSON.parse(text);
      } catch {
        return { ok: false, unavailable: true, reason: REFUSALS.down };
      }
      if (verdict.mayBeUnder18) return { ok: false, reason: REFUSALS.minor };
      if (verdict.nudeOrSexual) return { ok: false, reason: REFUSALS.nude };
      if (verdict.intimateWear) return { ok: false, reason: REFUSALS.intimate };
      if (kind === 'photo' && verdict.showsPerson === false) {
        return { ok: false, reason: 'We could not see a person in this photo. Use a clear, full-body photo of yourself.' };
      }
      return { ok: true };
    },
  };
}
