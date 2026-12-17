// Privacy policy and terms, served at /privacy and /terms. The operator name and
// contact email come from the environment, so the text is the same for every host.
// The facts below describe what the server really does: change them with the code.

const esc = (s) =>
  String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);

const UPDATED = '21 October 2026';

const STYLE = `
  :root { color-scheme: light dark; --bg:#faf7f2; --fg:#1d1b19; --muted:#6b645c; --line:#e7e0d6; --accent:#b5452b; }
  @media (prefers-color-scheme: dark) { :root { --bg:#161412; --fg:#f2ede6; --muted:#a59c91; --line:#38322c; --accent:#e07a5f; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
  h1 { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.01em; }
  h2 { font-size: 18px; margin: 28px 0 6px; }
  .muted { color: var(--muted); font-size: 14px; }
  a { color: var(--accent); }
  li { margin: 4px 0; }
  nav { margin-top: 36px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 14px; }
`;

function page(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Camerino</title><style>${STYLE}</style></head>
<body><main>
<h1>${esc(title)}</h1>
<p class="muted">Last updated ${UPDATED}</p>
${body}
<nav><a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of use</a></nav>
</main></body></html>`;
}

// A missing setting must be visible on the page, not silently blank.
const operator = (c) => esc(c.operatorName || '[operator name not set]');
const contact = (c) => {
  const mail = c.contactEmail ? esc(c.contactEmail) : '[contact email not set]';
  return c.contactEmail ? `<a href="mailto:${mail}">${mail}</a>` : mail;
};

export function privacyPage(config) {
  return page(
    'Privacy policy',
    `
<p>Camerino is a Chrome extension and a service that shows how clothes you find online might look on you. This policy explains what data it uses and why. It is run by <strong>${operator(config)}</strong> ("we"). Contact for any privacy question: ${contact(config)}.</p>

<h2>What we collect</h2>
<ul>
  <li><strong>Account:</strong> your email address and a hashed password (we cannot read your password), the time you signed up, and a sign-in token for each browser you use.</li>
  <li><strong>Photos of you:</strong> the photos you add. The extension makes them smaller (at most 1536 pixels on the long side) and removes hidden data such as GPS location before they leave your computer.</li>
  <li><strong>Clothing images:</strong> images you drag, paste or choose. If you use the right-click menu on a store page, we also read the product title, price, brand and page address from that page, only at that moment.</li>
  <li><strong>Results:</strong> the AI-generated images we make for you.</li>
  <li><strong>Usage:</strong> how many images you asked for today, to apply a daily limit.</li>
</ul>
<p>We do not collect your browsing history. The extension reads a page only when you right-click on it and choose a Camerino action. It does not run on pages in the background.</p>

<h2>Why we use it</h2>
<p>Only to give you the service: to sign you in, to make try-on images, to check that uploaded images are allowed, to apply limits, and to keep the service safe. We do not sell your data. We do not use it for advertising. We do not use your photos to identify you or to build a face profile.</p>

<h2>Who processes it</h2>
<ul>
  <li><strong>Google (Gemini API):</strong> receives your photo and the clothing images to make the try-on image, and to check that an uploaded image is allowed (for example, no nude images and no one under 18). Google processes them under its Gemini API terms.</li>
  <li><strong>Fly.io:</strong> hosts the service. Your data is stored on an encrypted disk in Paris, France. Fly.io may keep standard technical logs, such as IP addresses.</li>
</ul>
<p>Google may process data outside the European Economic Area. When this happens, transfers rely on the safeguards Google offers.</p>

<h2>How long we keep it</h2>
<p>Until you delete it. In the extension, open the account dialog and choose <em>Delete my account</em>. This removes your account, photos, clothing images and results from our service. Encrypted backups of the disk are kept for up to 5 days and then removed.</p>
<p>Each result has a link. Anyone who has the link can see that result. The link stops working when you delete the result or your account. Do not share links you do not want others to see.</p>

<h2>Your rights</h2>
<p>If you are in the European Economic Area or the United Kingdom, you can ask us to give you a copy of your data, correct it, delete it or limit its use, and you can object to how we use it. Deleting your account in the extension covers deletion. For anything else, write to ${contact(config)}. You can also complain to your national data protection authority.</p>
<p>Our legal basis is to provide the service you ask for (contract) and your consent when you add a photo. You can withdraw consent at any time by deleting the photo or your account.</p>

<h2>Adults only</h2>
<p>Camerino is for people aged 18 or older, and only for photos of yourself. We check uploaded images automatically and refuse images that may show a person under 18, nude or sexual images, and underwear or swimwear.</p>

<h2>Security</h2>
<p>Connections use HTTPS. Passwords and sign-in tokens are stored only as hashes. No system is perfectly secure, so please use a password you do not use elsewhere.</p>

<h2>Changes</h2>
<p>If we change this policy in a way that matters, we will update the date above and tell you in the extension.</p>`,
  );
}

export function termsPage(config) {
  return page(
    'Terms of use',
    `
<p>Camerino is run by <strong>${operator(config)}</strong> ("we"). By creating an account or using the extension, you agree to these terms. Questions: ${contact(config)}.</p>

<h2>What Camerino does</h2>
<p>Camerino uses AI to make an image of how a piece of clothing might look on you. The images are illustrations. They do not show whether an item fits or which size to buy, and they may differ from the real product. Every image is marked as AI-generated.</p>

<h2>Who may use it</h2>
<ul>
  <li>You must be 18 or older.</li>
  <li>You may upload only photos of yourself.</li>
  <li>You must have the right to use the images you add.</li>
</ul>

<h2>What you must not do</h2>
<ul>
  <li>Upload photos of other people, or of anyone under 18.</li>
  <li>Upload or create nude, sexual or intimate images, or try on underwear, lingerie or swimwear.</li>
  <li>Use Camerino to harass, deceive or harm anyone, or to make images of a person without their consent.</li>
  <li>Try to get around limits or safety checks, or to overload or attack the service.</li>
</ul>
<p>We may refuse an image, limit use, or close an account that breaks these rules.</p>

<h2>Limits and free use</h2>
<p>The service has daily limits on the number of images you can make. We may change the limits, or the service, at any time.</p>

<h2>Your content</h2>
<p>Your photos and the results stay yours. You give us permission to store and process them, and to send them to our AI provider, only to run the service for you. You can delete them at any time.</p>

<h2>No guarantee</h2>
<p>The service is provided "as is", without promises about quality, availability or fitness for a purpose. To the extent the law allows, we are not responsible for losses that come from relying on the images, for example from buying clothes. Nothing in these terms limits rights you have by law as a consumer.</p>

<h2>Ending your account</h2>
<p>You can delete your account at any time in the extension. We may end the service or an account, for example if the rules above are broken.</p>

<h2>Privacy</h2>
<p>How we handle your data is described in the <a href="/privacy">privacy policy</a>.</p>

<h2>Changes</h2>
<p>We may update these terms. If a change matters, we will update the date above and tell you in the extension. If you keep using Camerino after a change, you accept the new terms.</p>`,
  );
}
