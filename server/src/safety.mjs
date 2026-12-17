// Try-on of underwear and swimwear is the shortest path to non-consensual
// "undressing" imagery (Italy's Garante, the EU AI Act's nudifier ban, the US
// TAKE IT DOWN Act). The prototype refuses those categories outright; the
// image models' own safety filters are a second layer, not the only one.

const BLOCKED = [
  /lingerie/i,
  /\bbikinis?\b/i,
  /swim ?(suit|wear|ming costume)/i,
  /\bbathing suit/i,
  /\bunderwear\b/i,
  /\bundies\b/i,
  /\bbras?\b/i,
  /bralette/i,
  /\bthongs?\b/i,
  /\bg-?strings?\b/i,
  /\bintimates?\b/i,
  /\bbriefs\b/i,
  /\bboxers?\b/i,
  /\bnegligee/i,
  /\bbabydoll/i,
  /\bcostum[ei] da bagno/i,
  /\bintimo\b/i,
  /\breggisen/i,
  /\bmutand/i,
  /\bperizom/i,
  /\bslip uomo|slip donna/i,
];

export function checkGarment({ title, pageUrl, imageUrl } = {}) {
  const haystack = [title, pageUrl, imageUrl].filter(Boolean).join(' ').replace(/[-_/]+/g, ' ');
  const hit = BLOCKED.find((re) => re.test(haystack));
  if (hit) {
    return {
      ok: false,
      reason:
        'Camerino does not try on underwear, lingerie or swimwear. This keeps the tool from being misused to create intimate images of people.',
    };
  }
  return { ok: true };
}

export function checkPhotoConsent({ isMe, isAdult } = {}) {
  if (isMe !== true || isAdult !== true) {
    return {
      ok: false,
      reason: 'Only add photos of yourself, and only if you are 18 or older. Please confirm both.',
    };
  }
  return { ok: true };
}
