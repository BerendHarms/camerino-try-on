import { POSES } from '../poses.mjs';

// The prompt is where most of the "honest fitting room" promise lives: keep the
// real body and the real room, copy the garment faithfully, never undress.
export function tryOnPrompt({ garments, pose }) {
  const list = garments
    .map((g, i) => `- Image ${i + 2}: ${g.title ? `"${g.title}"` : 'a garment'}${g.brand ? ` by ${g.brand}` : ''}`)
    .join('\n');
  return [
    'You are a virtual fitting room.',
    'Image 1 is a photo of the shopper, taken in their own room.',
    `The other images show the product(s) they are considering:\n${list}`,
    '',
    'Create one photorealistic photo of the SAME person wearing these product(s).',
    'Rules:',
    "- Keep the person's identity exactly: face, hair, skin tone, body shape, proportions and height. Do not slim, enlarge, retouch or beautify the face or body.",
    '- Keep the same room, background, lighting and colour temperature as image 1.',
    '- Reproduce each product faithfully: same colour, pattern, fabric, length, cut, logos and details. Ignore any model, mannequin or background in the product images.',
    '- Replace only the clothing the products would replace. Keep everything else the person is wearing.',
    "- Show a realistic fit with natural folds and drape for this person's body. Do not make garments tighter, looser, shorter or longer than their cut suggests.",
    '- Never make the clothing more revealing than in the product images. The person stays fully and appropriately dressed.',
    `- Pose: ${POSES[pose].instruction}`,
    '',
    'Return only the image.',
  ].join('\n');
}

export function reposePrompt({ pose }) {
  return [
    'This is a photo of a person in their room.',
    'Create one photorealistic photo of the SAME person, wearing exactly the same clothes, in the same room with the same lighting.',
    "Keep their identity, face, body shape and proportions exactly. Do not slim, retouch or change the clothes in any way.",
    `Change only the pose: ${POSES[pose].instruction}`,
    'Return only the image.',
  ].join('\n');
}

export function closestAspectRatio(size) {
  if (!size?.width || !size?.height) return null;
  const ratios = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9'];
  const target = size.width / size.height;
  let best = null;
  for (const r of ratios) {
    const [w, h] = r.split(':').map(Number);
    const diff = Math.abs(Math.log(w / h / target));
    if (!best || diff < best.diff) best = { r, diff };
  }
  return best.r;
}
