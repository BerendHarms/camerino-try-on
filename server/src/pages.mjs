const esc = (s) =>
  String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);

const safeHref = (url) => (/^https?:\/\//i.test(url || '') ? esc(url) : '#');

const BASE_STYLE = `
  :root { color-scheme: light dark; --bg:#faf7f2; --fg:#1d1b19; --muted:#6b645c; --card:#fff; --line:#e7e0d6; --accent:#b5452b; }
  @media (prefers-color-scheme: dark) { :root { --bg:#161412; --fg:#f2ede6; --muted:#a59c91; --card:#211e1b; --line:#38322c; --accent:#e07a5f; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
  .muted { color: var(--muted); font-size: 14px; }
  a { color: var(--accent); }
`;

export function sharePage(tryon) {
  const running = tryon.status === 'queued' || tryon.status === 'running';
  const items = tryon.items
    .map(
      (i) =>
        `<li><strong>${esc(i.title || 'Item')}</strong>${i.brand ? ` · ${esc(i.brand)}` : ''}${
          i.pageUrl ? ` · <a href="${safeHref(i.pageUrl)}" rel="noopener noreferrer" target="_blank">${esc(i.store || 'store')}</a>` : ''
        }</li>`,
    )
    .join('');
  const label = tryon.provider === 'demo' ? 'Demo overlay · not a real try-on' : 'AI-generated image';
  const figures = tryon.results
    .map((r, n) =>
      r.error
        ? `<figure class="failed"><div>${esc(r.label)} failed<br><span class="muted">${esc(r.error)}</span></div></figure>`
        : `<figure><img src="${n}" alt="${esc(r.label)}" loading="lazy"><span class="badge">${esc(label)}</span><figcaption>${esc(r.label)}</figcaption></figure>`,
    )
    .join('');
  const pending = running
    ? tryon.poses
        .slice(tryon.results.length)
        .map(() => '<figure class="pending"><div>Rendering…</div></figure>')
        .join('')
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${running ? '<meta http-equiv="refresh" content="3">' : ''}
<title>Camerino try-on</title>
<style>${BASE_STYLE}
  ul { padding-left: 18px; margin: 12px 0 20px; }
  .grid { display:grid; gap:14px; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
  figure { position:relative; margin:0; background:var(--card); border:1px solid var(--line); border-radius:14px; overflow:hidden; }
  figure img { display:block; width:100%; height:auto; }
  figcaption { padding:8px 12px; font-size:14px; }
  .badge { position:absolute; top:8px; left:8px; background:rgba(0,0,0,.62); color:#fff; font-size:12px; padding:3px 8px; border-radius:999px; }
  .pending div, .failed div { aspect-ratio: 3 / 4; display:grid; place-items:center; text-align:center; padding:16px; color:var(--muted); }
  footer { margin-top: 28px; }
</style>
</head>
<body>
<main>
  <h1>Camerino try-on</h1>
  <p class="muted">${running ? 'Rendering, this page refreshes automatically.' : tryon.status === 'error' ? `Failed: ${esc(tryon.error)}` : `Made ${esc(new Date(tryon.createdAt).toLocaleString('en-GB'))}`}</p>
  <ul>${items}</ul>
  <section class="grid">${figures}${pending}</section>
  <footer class="muted">${esc(label)}. It shows how the garment might look, not whether it fits or which size to buy. Anyone with this link can see these images.</footer>
</main>
</body>
</html>`;
}

export function homePage(status, config = {}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Camerino</title><style>${BASE_STYLE}</style></head>
<body><main>
  <h1>Camerino</h1>
  <p>See clothes you find online on yourself, in your own room. Camerino is a Chrome extension: drag a garment image into the side panel and the AI shows how it might look on you.</p>
  <p class="muted">Service status: running with ${esc(status.providerLabel)}. API under <code>/api</code>.</p>
  ${config.contactEmail ? `<p>Support and privacy questions: <a href="mailto:${esc(config.contactEmail)}">${esc(config.contactEmail)}</a></p>` : ''}
  <p class="muted"><a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of use</a></p>
</main></body></html>`;
}
