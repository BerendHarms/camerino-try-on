// Pulls the product name, main image, price and brand out of a store's HTML.
// Most stores publish schema.org Product JSON-LD for search engines; Open Graph
// tags are the fallback.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

function absolute(url, base) {
  if (!url) return null;
  try {
    return new URL(decodeEntities(String(url).trim()), base).href;
  } catch {
    return null;
  }
}

function parseAttributes(tag) {
  const attrs = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return attrs;
}

function metaTags(html) {
  const out = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = parseAttributes(m[0]);
    const key = (a.property || a.name || a.itemprop || '').toLowerCase();
    if (key && a.content && !(key in out)) out[key] = a.content.trim();
  }
  return out;
}

function collectNodes(value, acc, depth = 0) {
  if (!value || depth > 8) return acc;
  if (Array.isArray(value)) {
    for (const v of value) collectNodes(v, acc, depth + 1);
  } else if (typeof value === 'object') {
    acc.push(value);
    if (value['@graph']) collectNodes(value['@graph'], acc, depth + 1);
    if (value.hasVariant) collectNodes(value.hasVariant, acc, depth + 1);
  }
  return acc;
}

export function jsonLdNodes(html) {
  const nodes = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      collectNodes(JSON.parse(m[1].trim()), nodes);
    } catch {
      // Stores often ship invalid JSON-LD; skip it.
    }
  }
  return nodes;
}

const isProduct = (node) =>
  [].concat(node['@type'] || []).some((t) => /^(Product|ProductGroup|IndividualProduct|ProductModel)$/i.test(String(t)));

function firstImage(image) {
  const first = Array.isArray(image) ? image[0] : image;
  if (!first) return null;
  if (typeof first === 'string') return first;
  return first.url || first.contentUrl || first['@id'] || null;
}

function firstOffer(offers) {
  const list = [].concat(offers || []);
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const price = o.price ?? o.lowPrice ?? o.priceSpecification?.price;
    if (price !== undefined && price !== null && price !== '') {
      return { price: String(price), currency: o.priceCurrency || o.priceSpecification?.priceCurrency || null };
    }
    if (o.offers) {
      const nested = firstOffer(o.offers);
      if (nested.price) return nested;
    }
  }
  return { price: null, currency: null };
}

export function extractProduct(html, pageUrl) {
  const product = jsonLdNodes(html).find(isProduct);
  const meta = metaTags(html);
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];

  const offer = product ? firstOffer(product.offers) : { price: null, currency: null };
  const brand = product?.brand ? (typeof product.brand === 'string' ? product.brand : product.brand.name) : null;
  let store = null;
  try {
    store = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    // leave empty
  }

  return {
    title: decodeEntities(product?.name || meta['og:title'] || meta['twitter:title'] || titleTag || '').trim() || null,
    imageUrl: absolute(firstImage(product?.image) || meta['og:image'] || meta['og:image:url'] || meta['twitter:image'], pageUrl),
    price: offer.price || meta['product:price:amount'] || meta['og:price:amount'] || null,
    currency: offer.currency || meta['product:price:currency'] || meta['og:price:currency'] || null,
    brand: brand ? decodeEntities(brand).trim() : meta['product:brand'] || meta['og:brand'] || null,
    store,
  };
}
