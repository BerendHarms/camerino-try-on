import { Api } from './lib/api.js';

const $ = (id) => document.getElementById(id);
const MAX_PHOTO_EDGE = 1536;
const DEFAULT_SERVER = 'https://camerino-try-on.fly.dev';

const state = {
  api: null,
  status: null,
  photos: [],
  items: [],
  tryons: [],
  selected: new Set(),
  poses: new Set(['original']),
  handledPicks: new Set(),
  pollTimer: null,
};

const imageCache = new Map();

// ---- helpers -----------------------------------------------------------------

let toastTimer;
function toast(message, { error = false, ms = 3500 } = {}) {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c);
  return node;
}

async function authedImg(path, alt = '') {
  const img = el('img', { alt, loading: 'lazy' });
  try {
    if (!imageCache.has(path)) imageCache.set(path, state.api.objectUrl(path));
    img.src = await imageCache.get(path);
  } catch {
    imageCache.delete(path);
  }
  return img;
}

function forgetImage(path) {
  const cached = imageCache.get(path);
  if (cached) cached.then((url) => URL.revokeObjectURL(url)).catch(() => {});
  imageCache.delete(path);
}

function formatPrice(item) {
  if (!item.price) return null;
  const n = Number(item.price);
  if (item.currency && Number.isFinite(n)) {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: item.currency }).format(n);
    } catch {
      // unknown currency code
    }
  }
  return `${item.price}${item.currency ? ` ${item.currency}` : ''}`;
}

// Resize to a sensible size and re-encode as JPEG: faster uploads, cheaper
// generations, and no EXIF metadata (including GPS location) leaves the device.
async function prepareImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.9);
}

// ---- connection --------------------------------------------------------------

async function loadSettings() {
  return chrome.storage.local.get({ serverUrl: DEFAULT_SERVER, token: '', poses: ['original'] });
}

async function connect(serverUrl, token, { silent = false } = {}) {
  const api = new Api(serverUrl, token);
  try {
    state.status = await api.get('/api/me');
  } catch (e) {
    if (!silent) showAuthError(e.status === 401 ? 'That access token is not right.' : e.message);
    return false;
  }
  api.onUnauthorized = () => {
    chrome.storage.local.set({ token: '' });
    showConnect();
    toast('You were signed out. Please sign in again.', { error: true });
  };
  state.api = api;
  await chrome.storage.local.set({ serverUrl: api.base, token });
  $('connect').hidden = true;
  $('settings-btn').hidden = false;
  $('guide-btn').hidden = false;
  $('app').hidden = false;
  $('guide').hidden = (await chrome.storage.local.get({ guideDismissed: false })).guideDismissed;
  renderEngine();
  renderPoses();
  await refreshAll();
  return true;
}

function showConnect() {
  state.api = null;
  $('app').hidden = true;
  $('engine').hidden = true;
  $('connect').hidden = false;
  $('settings-btn').hidden = true;
  $('guide-btn').hidden = true;
  $('password').value = '';
  $('token').value = '';
  $('connect-error').hidden = true;
  loadAuthConfig();
}

// ---- sign-in -----------------------------------------------------------------

let authMode = 'login';
let authConfig = null;

function showAuthError(message) {
  $('connect-error').textContent = message;
  $('connect-error').hidden = false;
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === 'signup';
  $('tab-login').setAttribute('aria-selected', String(!signup));
  $('tab-signup').setAttribute('aria-selected', String(signup));
  $('signup-only').hidden = !signup;
  $('code-row').hidden = !(signup && authConfig?.needsCode);
  $('password').autocomplete = signup ? 'new-password' : 'current-password';
  $('terms-link').href = `${serverUrl().replace(/\/+$/, '')}/terms`;
  $('privacy-link').href = `${serverUrl().replace(/\/+$/, '')}/privacy`;
  $('auth-btn').textContent = signup ? 'Create account' : 'Sign in';
  $('auth-btn').disabled = signup && authConfig?.signup === 'closed';
  $('connect-error').hidden = true;
  if (signup && authConfig?.signup === 'closed') showAuthError('Sign-up is closed right now. Ask for an invite.');
}

const serverUrl = () => $('server-url').value.trim() || DEFAULT_SERVER;

async function loadAuthConfig() {
  try {
    authConfig = await new Api(serverUrl(), '').get('/api/auth/config');
  } catch {
    authConfig = null; // the sign-in itself reports a server that cannot be reached
  }
  setAuthMode(authMode);
}

async function submitAuth(e) {
  e.preventDefault();
  $('connect-error').hidden = true;
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!email || !password) return showAuthError('Enter your email and password.');
  if (authMode === 'signup' && !$('adult').checked) return showAuthError('Please confirm that you are 18 or older.');
  $('auth-btn').disabled = true;
  try {
    const body = { email, password, ...(authMode === 'signup' ? { adult: $('adult').checked, code: $('code').value.trim() } : {}) };
    const res = await new Api(serverUrl(), '').post(`/api/auth/${authMode}`, body);
    await connect(serverUrl(), res.token);
  } catch (err) {
    showAuthError(err.message);
  } finally {
    $('auth-btn').disabled = false;
  }
}

function renderEngine() {
  const pill = $('engine');
  pill.hidden = false;
  pill.textContent = state.status.demo ? 'Demo mode' : state.status.providerLabel.split(' (')[0];
  pill.title = state.status.demo
    ? 'No AI key on the server: results are a simple overlay. Set GEMINI_API_KEY or FASHN_API_KEY.'
    : state.status.providerLabel;
  pill.classList.toggle('demo', state.status.demo);
}

// ---- data --------------------------------------------------------------------

async function refreshAll() {
  const [photos, items, tryons] = await Promise.all([
    state.api.get('/api/photos'),
    state.api.get('/api/items'),
    state.api.get('/api/tryons'),
  ]);
  state.photos = photos;
  state.items = items;
  state.tryons = tryons;
  for (const id of [...state.selected]) if (!items.some((i) => i.id === id)) state.selected.delete(id);
  if (!state.selected.size && items[0]) state.selected.add(items[0].id);
  renderPhotos();
  renderItems();
  renderResults();
  schedulePoll();
}

// ---- photos ------------------------------------------------------------------

async function renderPhotos() {
  const box = $('photos');
  const cards = await Promise.all(
    state.photos.map(async (p) =>
      el(
        'div',
        { class: `photo${p.primary ? ' primary' : ''}` },
        el(
          'button',
          {
            class: 'select',
            type: 'button',
            title: p.primary ? `${p.label} (used for try-ons)` : `Use "${p.label}" for try-ons`,
            onclick: () => setPrimary(p),
          },
          await authedImg(p.imagePath, p.label),
        ),
        p.primary ? el('span', { class: 'tag' }, 'In use') : null,
        el('button', { class: 'remove', type: 'button', 'aria-label': `Delete ${p.label}`, title: 'Delete photo', onclick: () => deletePhoto(p) }, '×'),
      ),
    ),
  );
  box.replaceChildren(...cards);
  $('photo-hint').hidden = state.photos.length > 0;
  $('app').classList.toggle('no-photos', state.photos.length === 0);
  updateTryButton();
}

async function setPrimary(photo) {
  if (photo.primary) return;
  await state.api.post(`/api/photos/${photo.id}/primary`);
  state.photos = await state.api.get('/api/photos');
  renderPhotos();
}

async function deletePhoto(photo) {
  if (!confirm(`Delete "${photo.label}"?`)) return;
  await state.api.del(`/api/photos/${photo.id}`);
  forgetImage(photo.imagePath);
  state.photos = await state.api.get('/api/photos');
  renderPhotos();
}

let pendingPhoto = null;

async function onPhotoChosen(file) {
  if (!file) return;
  try {
    pendingPhoto = await prepareImage(file);
  } catch {
    toast('That file could not be read as an image.', { error: true });
    return;
  }
  $('consent-preview').src = pendingPhoto;
  $('c-me').checked = false;
  $('c-adult').checked = false;
  $('c-ok').disabled = true;
  $('consent').showModal();
}

async function onConsentClosed() {
  const image = pendingPhoto;
  pendingPhoto = null;
  $('photo-file').value = '';
  if ($('consent').returnValue !== 'ok' || !image) return;
  try {
    await state.api.post('/api/photos', {
      image,
      label: $('c-label').value.trim() || 'My photo',
      isMe: $('c-me').checked,
      isAdult: $('c-adult').checked,
    });
    state.photos = await state.api.get('/api/photos');
    renderPhotos();
    toast('Photo added.');
  } catch (e) {
    toast(e.message, { error: true });
  }
}

// ---- picked items ------------------------------------------------------------

async function renderItems() {
  const list = $('items');
  const rows = await Promise.all(
    state.items.map(async (item) => {
      const checked = state.selected.has(item.id);
      const thumb = await authedImg(item.imagePath, item.title || 'Item');
      thumb.className = 'thumb';
      const sub = [item.brand, item.store, formatPrice(item)].filter(Boolean).join(' · ');
      return el(
        'li',
        { class: `item${checked ? ' selected' : ''}` },
        el('input', {
          type: 'checkbox',
          checked,
          'aria-label': `Include ${item.title || 'item'}`,
          onchange: (e) => toggleItem(item.id, e.target.checked),
        }),
        thumb,
        el('div', { class: 'meta' }, el('div', { class: 'title', title: item.title || '' }, item.title || 'Untitled item'), el('div', { class: 'sub' }, sub)),
        el('button', { class: 'x', type: 'button', title: 'Remove', 'aria-label': 'Remove item', onclick: () => removeItem(item) }, '×'),
      );
    }),
  );
  list.replaceChildren(...rows);
  $('items-empty').hidden = state.items.length > 0;
  updateTryButton();
}

function toggleItem(id, on) {
  const max = state.status?.maxGarments || 3;
  if (on && state.selected.size >= max) {
    toast(`Pick at most ${max} items for one outfit.`);
    renderItems();
    return;
  }
  if (on) state.selected.add(id);
  else state.selected.delete(id);
  renderItems();
}

async function removeItem(item) {
  await state.api.del(`/api/items/${item.id}`);
  forgetImage(item.imagePath);
  state.selected.delete(item.id);
  state.items = await state.api.get('/api/items');
  renderItems();
}

async function handlePick(pick) {
  if (!pick || state.handledPicks.has(pick.id)) return;
  state.handledPicks.add(pick.id);
  await chrome.storage.session.remove('pendingPick');
  if (!state.api) {
    toast('Connect to your Camerino server first.', { error: true });
    return;
  }
  if (!pick.imageUrl && !pick.fallbackImageUrl) {
    toast('No product photo found on that page. Right-click the photo itself instead.', { error: true, ms: 6000 });
    return;
  }
  const fromUrl = pick.imageUrl && /^https?:/i.test(pick.imageUrl);
  const body = {
    imageUrl: fromUrl ? pick.imageUrl : pick.imageUrl?.startsWith('data:') ? undefined : pick.fallbackImageUrl,
    imageData: pick.imageUrl?.startsWith('data:') ? pick.imageUrl : undefined,
    pageUrl: pick.pageUrl,
    title: pick.title,
    price: pick.price,
    currency: pick.currency,
    brand: pick.brand,
  };
  toast('Adding item…');
  let item;
  try {
    item = await state.api.post('/api/items', body);
  } catch (e) {
    toast(e.message, { error: true, ms: 6000 });
    return;
  }
  state.items = await state.api.get('/api/items');
  if (pick.autoTry) state.selected = new Set([item.id]);
  else if (state.selected.size < (state.status?.maxGarments || 3)) state.selected.add(item.id);
  renderItems();
  if (!pick.autoTry) {
    toast('Added to your picks.');
  } else if (!state.photos.length) {
    toast('Item added. Add a photo of yourself to try it on.', { ms: 5000 });
  } else {
    startTryon([item.id]);
  }
}

// ---- drag, drop and paste ----------------------------------------------------

// Reads what a drag or paste carries, best source first: real image files
// (screenshots, saved files), then an <img> in dragged HTML, then a plain URL.
function garmentsFromTransfer(dt) {
  const files = [...(dt.files || [])].filter((f) => f.type.startsWith('image/'));
  if (files.length) return files.map((file) => ({ file }));
  const html = dt.getData('text/html');
  const src = html && new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src');
  const uri = (dt.getData('text/uri-list') || dt.getData('text/plain') || '').split('\n')[0].trim();
  const url = [src, uri].find((u) => u && /^(https?:|data:image\/)/i.test(u));
  return url ? [{ url }] : [];
}

async function addGarment({ file, url }) {
  if (!state.api) {
    toast('Connect to your Camerino server first.', { error: true });
    return;
  }
  toast('Adding item…');
  let item;
  try {
    const body = file
      ? { imageData: await prepareImage(file), title: file.name?.replace(/\.[a-z0-9]+$/i, '') || 'Pasted image' }
      : url.startsWith('data:')
        ? { imageData: url, title: 'Dropped image' }
        : { imageUrl: url };
    item = await state.api.post('/api/items', body);
  } catch (e) {
    toast(e.message, { error: true, ms: 6000 });
    return;
  }
  state.items = await state.api.get('/api/items');
  state.selected = new Set([item.id]);
  renderItems();
  if (!state.photos.length) toast('Item added. Add a photo of yourself to try it on.', { ms: 5000 });
  else startTryon([item.id]);
}

async function onGarmentsDropped(dt) {
  const garments = garmentsFromTransfer(dt);
  if (!garments.length) {
    toast('No image found. Try saving the picture and choosing the file, or paste a screenshot.', { error: true, ms: 6000 });
    return;
  }
  // One image becomes one try-on. Several images are queued as picks to combine.
  if (garments.length === 1) return addGarment(garments[0]);
  for (const g of garments.slice(0, state.status?.maxGarments || 3)) await addGarment(g);
}

function wireDropZone() {
  const zone = $('dropzone');
  const over = (on) => zone.classList.toggle('over', on);
  zone.addEventListener('click', () => $('garment-file').click());
  zone.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), $('garment-file').click()));
  $('garment-file').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) onGarmentsDropped({ files, getData: () => '' });
  });
  // The whole panel accepts drops, so the user does not have to aim at the box.
  for (const type of ['dragenter', 'dragover']) {
    document.addEventListener(type, (e) => {
      e.preventDefault();
      over(true);
    });
  }
  document.addEventListener('dragleave', (e) => !e.relatedTarget && over(false));
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    over(false);
    if (!$('consent').open) onGarmentsDropped(e.dataTransfer);
  });
  document.addEventListener('paste', (e) => {
    if ($('app').hidden || e.target.closest?.('input, textarea')) return;
    if (garmentsFromTransfer(e.clipboardData).length) {
      e.preventDefault();
      onGarmentsDropped(e.clipboardData);
    }
  });
}

// ---- first-run guide ---------------------------------------------------------

async function showGuide(on) {
  $('guide').hidden = !on;
  if (!on) await chrome.storage.local.set({ guideDismissed: true });
}

// ---- poses & try-on ----------------------------------------------------------

function renderPoses() {
  const available = state.status.poses.filter((p) => p.available).map((p) => p.id);
  for (const p of [...state.poses]) if (!available.includes(p)) state.poses.delete(p);
  if (!state.poses.size) state.poses.add('original');
  const box = $('poses');
  box.replaceChildren(
    ...state.status.poses.map((p) =>
      el(
        'button',
        {
          class: 'chip',
          type: 'button',
          'aria-pressed': String(state.poses.has(p.id)),
          disabled: !p.available,
          title: p.available ? '' : 'Needs a GEMINI_API_KEY on the server',
          onclick: () => {
            if (state.poses.has(p.id) && state.poses.size === 1) return;
            if (state.poses.has(p.id)) state.poses.delete(p.id);
            else state.poses.add(p.id);
            chrome.storage.local.set({ poses: [...state.poses] });
            renderPoses();
            updateTryButton();
          },
        },
        p.label,
      ),
    ),
  );
}

function updateTryButton() {
  const btn = $('tryon-btn');
  const hint = $('tryon-hint');
  const n = state.selected.size;
  btn.disabled = !state.photos.length || !n;
  btn.textContent = n > 1 ? `Try on outfit (${n} items)` : 'Try on';
  hint.textContent = !state.photos.length
    ? 'Add a photo of yourself first.'
    : !n
      ? 'Tick the items to try on together.'
      : `${state.poses.size} pose${state.poses.size > 1 ? 's' : ''} · one image each`;
}

async function startTryon(itemIds = [...state.selected]) {
  try {
    const order = state.status.poses.map((p) => p.id);
    const tryon = await state.api.post('/api/tryons', { itemIds, poses: order.filter((p) => state.poses.has(p)) });
    state.tryons = [tryon, ...state.tryons];
    renderResults();
    schedulePoll();
    $('results-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    toast(e.message, { error: true });
  }
}

const isActive = (t) => t.status === 'queued' || t.status === 'running';

function schedulePoll() {
  clearTimeout(state.pollTimer);
  if (!state.tryons.some(isActive)) return;
  state.pollTimer = setTimeout(async () => {
    try {
      const updated = await Promise.all(state.tryons.map((t) => (isActive(t) ? state.api.get(`/api/tryons/${t.id}`) : t)));
      state.tryons = updated;
      renderResults();
    } catch {
      // keep polling; the server may be restarting
    }
    schedulePoll();
  }, 1500);
}

async function renderResults() {
  const recent = state.tryons.slice(0, 12);
  $('results-section').hidden = recent.length === 0;
  const label = (t) => (t.aiGenerated ? 'AI-generated' : 'Demo overlay');
  const cards = await Promise.all(
    recent.map(async (t) => {
      const shots = await Promise.all(
        t.results.map(async (r) => {
          if (r.error) return el('figure', { class: 'shot failed', title: r.error }, `${r.label} failed: ${r.error}`);
          const img = await authedImg(r.imagePath, `${r.label} try-on`);
          img.addEventListener('click', () => chrome.tabs.create({ url: t.shareUrl }));
          return el('figure', { class: 'shot' }, img, el('span', { class: 'badge' }, label(t)), el('figcaption', {}, r.label));
        }),
      );
      if (isActive(t)) {
        for (const pose of t.poses.slice(t.results.length)) {
          const p = state.status.poses.find((x) => x.id === pose);
          shots.push(el('figure', { class: 'shot pending' }, `${p?.label || pose}…`));
        }
      }
      const state_ = isActive(t)
        ? `Rendering ${t.results.length + 1}/${t.poses.length}`
        : t.status === 'error'
          ? 'Failed'
          : t.status === 'partial'
            ? 'Partly done'
            : new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return el(
        'article',
        { class: 'result' },
        el('header', {}, el('div', { class: 'names' }, t.items.map((i) => i.title || 'Item').join(' + ')), el('span', { class: 'state' }, state_)),
        t.status === 'error' && !t.results.length ? el('p', { class: 'error', style: 'padding: 0 12px' }, t.error) : null,
        el('div', { class: 'shots' }, shots),
        el(
          'footer',
          {},
          el('a', { href: t.shareUrl, target: '_blank', rel: 'noopener' }, 'Open / share'),
          el('button', { class: 'link', type: 'button', onclick: () => deleteTryon(t) }, 'Delete'),
        ),
      );
    }),
  );
  $('results').replaceChildren(...cards);
}

async function deleteTryon(t) {
  await state.api.del(`/api/tryons/${t.id}`);
  t.results.forEach((r) => r.imagePath && forgetImage(r.imagePath));
  state.tryons = state.tryons.filter((x) => x.id !== t.id);
  renderResults();
}

// ---- settings ----------------------------------------------------------------

async function openSettings() {
  $('s-account').textContent = state.status?.account?.email || 'an access token';
  $('s-engine').textContent = state.status?.providerLabel || 'not connected';
  $('s-server').textContent = state.api?.base || '';
  $('s-delete').hidden = !state.status?.account;
  $('settings').returnValue = ''; // an Esc close must not repeat the last action
  $('settings').showModal();
}

async function onSettingsClosed() {
  const action = $('settings').returnValue;
  if (action === 'signout') {
    await state.api.post('/api/auth/logout').catch(() => {});
  } else if (action === 'delete') {
    if (!confirm('Delete your account and all your photos, items and results? This cannot be undone.')) return;
    try {
      await state.api.del('/api/account');
    } catch (e) {
      toast(e.message, { error: true });
      return;
    }
    toast('Your account was deleted.');
  } else {
    return;
  }
  imageCache.clear();
  state.selected.clear();
  await chrome.storage.local.set({ token: '' });
  showConnect();
}

// ---- wiring ------------------------------------------------------------------

$('auth-form').addEventListener('submit', submitAuth);
$('tab-login').addEventListener('click', () => setAuthMode('login'));
$('tab-signup').addEventListener('click', () => setAuthMode('signup'));
$('server-url').addEventListener('change', loadAuthConfig);
$('token-btn').addEventListener('click', () => {
  $('connect-error').hidden = true;
  connect(serverUrl(), $('token').value.trim());
});
$('add-photo-btn').addEventListener('click', () => $('photo-file').click());
$('photo-file').addEventListener('change', (e) => onPhotoChosen(e.target.files[0]));
for (const id of ['c-me', 'c-adult']) {
  $(id).addEventListener('change', () => ($('c-ok').disabled = !($('c-me').checked && $('c-adult').checked)));
}
$('consent').addEventListener('close', onConsentClosed);
$('tryon-btn').addEventListener('click', () => startTryon());
$('guide-close').addEventListener('click', () => showGuide(false));
$('guide-btn').addEventListener('click', () => ($('guide').hidden = !$('guide').hidden));
wireDropZone();
$('settings-btn').addEventListener('click', openSettings);
$('settings').addEventListener('close', onSettingsClosed);
$('delete-all-btn').addEventListener('click', async () => {
  if (!confirm('Delete all your photos, picked items and try-ons from the server?')) return;
  await state.api.del('/api/me');
  imageCache.clear();
  state.selected.clear();
  await refreshAll();
  toast('All your data was deleted.');
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'camerino:pick') handlePick(msg.pick);
});

(async function init() {
  const settings = await loadSettings();
  state.poses = new Set(settings.poses?.length ? settings.poses : ['original']);
  $('server-url').value = settings.serverUrl;
  const ok = settings.token ? await connect(settings.serverUrl, settings.token, { silent: true }) : false;
  if (!ok) showConnect();
  const { pendingPick } = await chrome.storage.session.get('pendingPick');
  if (pendingPick) handlePick(pendingPick);
})();
