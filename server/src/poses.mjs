export const POSES = {
  original: {
    label: 'As photographed',
    instruction: 'Keep exactly the same pose, framing and camera angle as in the shopper photo.',
  },
  turn: {
    label: 'Side turn',
    instruction:
      'The person has turned about 45 degrees to their left, so the side of the outfit and how it sits on the body are visible. Same room and camera position.',
  },
  walk: {
    label: 'Walking',
    instruction:
      'The person is walking naturally across the same room, mid-stride, so the movement and drape of the garment are visible. Same camera position.',
  },
};

export const DEFAULT_POSES = ['original'];

export function normalizePoses(poses) {
  const list = (Array.isArray(poses) && poses.length ? poses : DEFAULT_POSES).map(String);
  const unique = [...new Set(list)];
  const bad = unique.filter((p) => !POSES[p]);
  if (bad.length) throw new Error(`Unknown pose: ${bad.join(', ')}. Use ${Object.keys(POSES).join(', ')}.`);
  return unique;
}
