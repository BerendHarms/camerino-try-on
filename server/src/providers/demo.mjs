import { imageSize, toDataUrl } from '../images.mjs';
import { POSES } from '../poses.mjs';

// No API key? The demo provider still exercises the whole flow (extension,
// Claude plugin, jobs, result pages) by pasting the product photo over the
// shopper photo in an SVG. It is clearly labelled and is not a try-on.
const POSE_TRANSFORMS = {
  original: '',
  turn: 'skewY(-4) scale(0.92 1)',
  walk: 'rotate(-5)',
};

const escapeXml = (s) =>
  String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);

export function createDemoProvider() {
  return {
    name: 'demo',
    label: 'Demo (no AI)',
    capabilities: { poses: true, maxGarments: 3 },
    async tryOn({ person, garments, pose }) {
      const { width: w, height: h } = imageSize(person.buf) || { width: 768, height: 1024 };
      const slotH = (h * 0.5) / garments.length;
      const layers = garments
        .map((g, i) => {
          const x = w * 0.27;
          const y = h * 0.22 + i * slotH;
          const cx = x + w * 0.23;
          const cy = y + slotH / 2;
          return `<g transform="translate(${cx} ${cy}) ${POSE_TRANSFORMS[pose]} translate(${-cx} ${-cy})">
  <image href="${toDataUrl(g)}" x="${x}" y="${y}" width="${w * 0.46}" height="${slotH}" preserveAspectRatio="xMidYMid meet" opacity="0.93"/>
</g>`;
        })
        .join('\n');
      const band = Math.max(28, Math.round(h * 0.06));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<image href="${toDataUrl(person)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>
${layers}
<rect x="0" y="${h - band}" width="${w}" height="${band}" fill="#111" opacity="0.72"/>
<text x="${w / 2}" y="${h - band * 0.33}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${band * 0.42}" fill="#fff">DEMO · not a real try-on · ${escapeXml(POSES[pose].label)}</text>
</svg>`;
      return { mime: 'image/svg+xml', buf: Buffer.from(svg, 'utf8') };
    },
  };
}
