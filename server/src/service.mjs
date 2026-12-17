import { decodeDataUrl, extFor, fetchHtml, fetchImage, imageSize } from './images.mjs';
import { POSES, normalizePoses } from './poses.mjs';
import { extractProduct } from './product.mjs';
import { createLimiter } from './ratelimit.mjs';
import { checkGarment, checkPhotoConsent } from './safety.mjs';
import { newId } from './store.mjs';

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// All behaviour shared by the extension API and the Claude MCP tools.
export function createService({ config, store, providers, fetchImpl, dailyImages = 0, globalUsage = null }) {
  const { main, poser, screener } = providers;

  // The owner (no daily image limit) has no upload limit either.
  const uploads = dailyImages ? createLimiter({ max: config.userDailyUploads, windowMs: 24 * 60 * 60_000 }) : null;
  function countUpload() {
    if (uploads && !uploads.take('all')) {
      throw new UserError(`You can add up to ${config.userDailyUploads} photos and items per day. Please try again tomorrow.`, 429);
    }
  }

  // Refuses unsafe images. If the check cannot run, the image is refused too (fail closed).
  async function screenImage(image, kind) {
    if (!screener) return;
    const verdict = await screener.screen(image, kind);
    if (!verdict.ok) throw new UserError(verdict.reason, verdict.unavailable ? 503 : 422);
  }
  const fetchOpts = { allowPrivate: config.allowPrivateFetch, fetchImpl };

  for (const t of store.list('tryons')) {
    if (t.status === 'queued' || t.status === 'running') {
      store.update('tryons', t.id, { status: 'error', error: 'Interrupted by a server restart' });
    }
  }

  const publicPhoto = (p) => ({
    id: p.id,
    label: p.label,
    primary: !!p.primary,
    width: p.width,
    height: p.height,
    createdAt: p.createdAt,
    imagePath: `/api/photos/${p.id}/image`,
  });

  const publicItem = (i) => ({
    id: i.id,
    title: i.title,
    brand: i.brand,
    price: i.price,
    currency: i.currency,
    store: i.store,
    pageUrl: i.pageUrl,
    imageUrl: i.imageUrl,
    createdAt: i.createdAt,
    imagePath: `/api/items/${i.id}/image`,
  });

  const publicTryon = (t) => ({
    id: t.id,
    status: t.status,
    error: t.error || null,
    photoId: t.photoId,
    items: t.items,
    poses: t.poses,
    provider: t.provider,
    results: t.results.map((r, n) => ({
      pose: r.pose,
      label: POSES[r.pose]?.label || r.pose,
      ...(r.error ? { error: r.error } : { mime: r.mime, imagePath: `/api/tryons/${t.id}/images/${n}` }),
    })),
    aiGenerated: t.provider !== 'demo',
    shareUrl: `${config.publicUrl}/r/${t.shareId}/`,
    createdAt: t.createdAt,
    finishedAt: t.finishedAt || null,
  });

  function primaryPhoto() {
    return store.find('photos', (p) => p.primary) || store.list('photos')[0] || null;
  }

  // ---- photos of the shopper -------------------------------------------------

  async function addPhoto({ image, label, isMe, isAdult, source = 'upload' }) {
    const consent = checkPhotoConsent({ isMe, isAdult });
    if (!consent.ok) throw new UserError(consent.reason);
    if (store.list('photos').length >= config.maxPhotos) {
      throw new UserError(`You can keep up to ${config.maxPhotos} photos. Delete one first.`);
    }
    countUpload();
    await screenImage(image, 'photo');
    const id = newId('ph');
    const file = store.writeFile('photos', `${id}.${extFor(image.mime)}`, image.buf);
    const size = imageSize(image.buf) || {};
    const rec = store.insert('photos', {
      id,
      label: String(label || 'My photo').slice(0, 80),
      mime: image.mime,
      file,
      width: size.width || null,
      height: size.height || null,
      source,
      primary: store.list('photos').length === 0,
      consent: { isMe: true, isAdult: true, at: new Date().toISOString() },
    });
    return publicPhoto(rec);
  }

  async function addPhotoFromUrl({ url, label, isMe, isAdult }) {
    const consent = checkPhotoConsent({ isMe, isAdult });
    if (!consent.ok) throw new UserError(consent.reason);
    let image;
    try {
      image = await fetchImage(url, fetchOpts);
    } catch (e) {
      throw new UserError(`Couldn't download that photo (${e.message})`, 422);
    }
    return addPhoto({ image, label, isMe, isAdult, source: 'url' });
  }

  function setPrimaryPhoto(id) {
    if (!store.get('photos', id)) throw new UserError('Photo not found', 404);
    for (const p of store.list('photos')) store.update('photos', p.id, { primary: p.id === id });
    return publicPhoto(store.get('photos', id));
  }

  function deletePhoto(id) {
    const rec = store.remove('photos', id);
    if (!rec) throw new UserError('Photo not found', 404);
    store.deleteFile(rec.file);
    if (rec.primary) {
      const next = store.list('photos')[0];
      if (next) store.update('photos', next.id, { primary: true });
    }
    return { deleted: id };
  }

  // ---- garments picked while shopping ----------------------------------------

  // imageData (a data: URL) covers stores that inline their product images.
  async function addItem({ imageUrl, imageData, pageUrl, title, price, currency, brand, source = 'extension' }) {
    if (!imageUrl && !imageData) throw new UserError('Pick a product image');
    const verdict = checkGarment({ title, pageUrl, imageUrl });
    if (!verdict.ok) throw new UserError(verdict.reason, 422);

    const existing = imageUrl && store.find('items', (i) => i.imageUrl === imageUrl);
    if (existing) return publicItem(existing);

    let image;
    try {
      image = imageData ? decodeDataUrl(imageData) : await fetchImage(imageUrl, { referer: pageUrl, ...fetchOpts });
    } catch (e) {
      throw new UserError(`Couldn't download that product image (${e.message}). Try right-clicking the main product photo.`, 422);
    }
    countUpload();
    await screenImage(image, 'garment');
    let storeName = null;
    try {
      storeName = new URL(pageUrl || imageUrl).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
    const id = newId('it');
    const file = store.writeFile('items', `${id}.${extFor(image.mime)}`, image.buf);
    const rec = store.insert('items', {
      id,
      title: title ? String(title).slice(0, 200) : null,
      brand: brand ? String(brand).slice(0, 80) : null,
      price: price != null ? String(price).slice(0, 20) : null,
      currency: currency ? String(currency).slice(0, 8) : null,
      store: storeName,
      pageUrl: pageUrl || null,
      imageUrl: imageUrl || null,
      mime: image.mime,
      file,
      source,
    });
    return publicItem(rec);
  }

  async function addItemFromPage(pageUrl) {
    let product;
    try {
      const { html, finalUrl } = await fetchHtml(pageUrl, fetchOpts);
      product = extractProduct(html, finalUrl);
    } catch (e) {
      throw new UserError(`Couldn't read that product page (${e.message}). Use the Chrome extension to pick the photo instead.`, 422);
    }
    if (!product.imageUrl) {
      throw new UserError("Couldn't find a product photo on that page. Use the Chrome extension to pick it instead.", 422);
    }
    return addItem({ ...product, pageUrl, source: 'page' });
  }

  function deleteItem(id) {
    const rec = store.remove('items', id);
    if (!rec) throw new UserError('Item not found', 404);
    store.deleteFile(rec.file);
    return { deleted: id };
  }

  // ---- try-on jobs -----------------------------------------------------------

  // Every pose asked for counts, failed or not: each one is a paid call.
  function quotaLeft() {
    return dailyImages ? Math.max(0, dailyImages - store.usageToday()) : null;
  }

  function createTryon({ photoId, itemIds, poses }) {
    const photo = photoId ? store.get('photos', photoId) : primaryPhoto();
    if (!photo) throw new UserError('Add a photo of yourself first', photoId ? 404 : 400);
    const ids = Array.isArray(itemIds) && itemIds.length ? itemIds : store.list('items').slice(0, 1).map((i) => i.id);
    if (!ids.length) throw new UserError('Pick at least one item to try on');
    if (ids.length > main.capabilities.maxGarments) {
      throw new UserError(`Try on at most ${main.capabilities.maxGarments} items at once`);
    }
    const items = ids.map((id) => {
      const item = store.get('items', id);
      if (!item) throw new UserError(`Item ${id} not found`, 404);
      return item;
    });
    let poseList;
    try {
      poseList = normalizePoses(poses);
    } catch (e) {
      throw new UserError(e.message);
    }

    const left = quotaLeft();
    if (left !== null && poseList.length > left) {
      throw new UserError(
        `Daily limit reached: ${dailyImages} try-on images per day, ${left} left today. It resets at midnight UTC.`,
        429,
      );
    }

    const globalLeft = globalUsage?.remaining() ?? null;
    if (globalLeft !== null && poseList.length > globalLeft) {
      throw new UserError('Camerino is at its daily capacity. Please try again tomorrow.', 503);
    }
    if (left !== null) store.addUsage(poseList.length);
    if (globalLeft !== null) globalUsage.add(poseList.length);
    const rec = store.insert('tryons', {
      id: newId('tr'),
      shareId: newId('s', 16),
      status: 'queued',
      photoId: photo.id,
      itemIds: ids,
      items: items.map((i) => ({ id: i.id, title: i.title, brand: i.brand, store: i.store, pageUrl: i.pageUrl })),
      poses: poseList,
      provider: main.name,
      results: [],
    });
    run(rec.id).catch((e) => store.update('tryons', rec.id, { status: 'error', error: e.message }));
    return publicTryon(rec);
  }

  async function run(id) {
    const job = store.update('tryons', id, { status: 'running' });
    const photo = store.get('photos', job.photoId);
    if (!photo) throw new Error('The photo was deleted');
    const person = { mime: photo.mime, buf: store.readFile(photo.file) };
    const garments = job.itemIds.map((itemId) => {
      const item = store.get('items', itemId);
      if (!item) throw new Error('An item was deleted');
      return { mime: item.mime, buf: store.readFile(item.file), title: item.title, brand: item.brand };
    });

    let base = null;
    for (const pose of job.poses) {
      if (!store.get('tryons', id)) return; // deleted while running
      let result;
      try {
        let image;
        if (pose === 'original' || main.capabilities.poses) {
          image = await main.tryOn({ person, garments, pose });
        } else if (poser) {
          base ??= await main.tryOn({ person, garments, pose: 'original' });
          image = await poser.repose({ image: base, pose });
        } else {
          throw new Error(`${main.label} only shows the original pose. Add a GEMINI_API_KEY for more poses.`);
        }
        if (pose === 'original') base = image;
        const n = store.get('tryons', id)?.results.length ?? 0;
        const file = store.writeFile('results', `${id}-${n}.${extFor(image.mime)}`, image.buf);
        result = { pose, mime: image.mime, file };
      } catch (e) {
        result = { pose, error: e.message };
      }
      store.update('tryons', id, (t) => ({ results: [...t.results, result] }));
    }

    const done = store.get('tryons', id);
    if (!done) return;
    const ok = done.results.filter((r) => !r.error).length;
    store.update('tryons', id, {
      status: ok === done.results.length ? 'done' : ok > 0 ? 'partial' : 'error',
      error: ok === 0 ? done.results[0]?.error || 'Try-on failed' : null,
      finishedAt: new Date().toISOString(),
    });
  }

  async function waitForTryon(id, timeoutMs = 120_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const t = store.get('tryons', id);
      if (!t) throw new UserError('Try-on not found', 404);
      if (!['queued', 'running'].includes(t.status)) return publicTryon(t);
      await new Promise((r) => setTimeout(r, 250));
    }
    return publicTryon(store.get('tryons', id));
  }

  function deleteTryon(id) {
    const rec = store.remove('tryons', id);
    if (!rec) throw new UserError('Try-on not found', 404);
    for (const r of rec.results) store.deleteFile(r.file);
    return { deleted: id };
  }

  function tryonImage(t, n) {
    const r = t?.results[Number(n)];
    if (!r || r.error) throw new UserError('Image not found', 404);
    return { mime: r.mime, buf: store.readFile(r.file) };
  }

  return {
    status: () => ({
      provider: main.name,
      providerLabel: main.label,
      demo: main.name === 'demo',
      poses: Object.entries(POSES).map(([id, p]) => ({
        id,
        label: p.label,
        available: id === 'original' || main.capabilities.poses || !!poser,
      })),
      maxGarments: main.capabilities.maxGarments,
      quota: dailyImages ? { dailyImages, left: quotaLeft() } : null,
      counts: { photos: store.list('photos').length, items: store.list('items').length, tryons: store.list('tryons').length },
    }),
    listPhotos: () => store.list('photos').map(publicPhoto),
    addPhoto,
    addPhotoFromUrl,
    setPrimaryPhoto,
    deletePhoto,
    photoImage(id) {
      const p = store.get('photos', id);
      if (!p) throw new UserError('Photo not found', 404);
      return { mime: p.mime, buf: store.readFile(p.file) };
    },
    listItems: () => store.list('items').map(publicItem),
    addItem,
    addItemFromPage,
    deleteItem,
    itemImage(id) {
      const i = store.get('items', id);
      if (!i) throw new UserError('Item not found', 404);
      return { mime: i.mime, buf: store.readFile(i.file) };
    },
    listTryons: () => store.list('tryons').map(publicTryon),
    getTryon(id) {
      const t = store.get('tryons', id);
      if (!t) throw new UserError('Try-on not found', 404);
      return publicTryon(t);
    },
    createTryon,
    waitForTryon,
    deleteTryon,
    tryonImage: (id, n) => tryonImage(store.get('tryons', id), n),
    shared(shareId) {
      const t = store.find('tryons', (x) => x.shareId === shareId);
      if (!t) throw new UserError('Not found', 404);
      return { tryon: publicTryon(t), image: (n) => tryonImage(t, n) };
    },
    deleteAll() {
      store.clearAll();
      return { deleted: true };
    },
  };
}
