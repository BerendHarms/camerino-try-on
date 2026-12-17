// Runs inside the shopping page via chrome.scripting.executeScript, so it must
// be fully self-contained (no imports, no outer variables).
//
// Reads what the store already publishes for search engines (schema.org
// Product JSON-LD, Open Graph tags) plus the alt text of the image the user
// right-clicked. Nothing else on the page is read.
export function extractProductInPage(clickedSrc) {
  const abs = (u) => {
    try {
      return u ? new URL(u, location.href).href : null;
    } catch {
      return null;
    }
  };
  const meta = (key) =>
    document.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute('content')?.trim() || null;

  const nodes = [];
  const collect = (value, depth) => {
    if (!value || depth > 8) return;
    if (Array.isArray(value)) return value.forEach((v) => collect(v, depth + 1));
    if (typeof value === 'object') {
      nodes.push(value);
      collect(value['@graph'], depth + 1);
      collect(value.hasVariant, depth + 1);
    }
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      collect(JSON.parse(script.textContent), 0);
    } catch {
      // invalid JSON-LD is common; ignore it
    }
  }
  const product = nodes.find((n) =>
    [].concat(n['@type'] || []).some((t) => /^(Product|ProductGroup|IndividualProduct|ProductModel)$/i.test(String(t))),
  );

  const firstImage = (image) => {
    const first = Array.isArray(image) ? image[0] : image;
    return typeof first === 'string' ? first : first?.url || first?.contentUrl || null;
  };
  const offerOf = (offers) => {
    for (const o of [].concat(offers || [])) {
      const price = o?.price ?? o?.lowPrice ?? o?.priceSpecification?.price;
      if (price !== undefined && price !== null && price !== '') {
        return { price: String(price), currency: o.priceCurrency || o.priceSpecification?.priceCurrency || null };
      }
    }
    return { price: null, currency: null };
  };

  const clicked = clickedSrc
    ? [...document.images].find((img) => img.currentSrc === clickedSrc || img.src === clickedSrc)
    : null;
  const alt = clicked?.alt?.trim() || null;
  const offer = offerOf(product?.offers);
  const brand = product?.brand ? (typeof product.brand === 'string' ? product.brand : product.brand.name) : null;

  // Is the clicked image this page's product, or e.g. a "complete the look"
  // suggestion? Compare host + path (CDNs vary the query string for sizes).
  const key = (u) => {
    try {
      const x = new URL(u, location.href);
      return x.host + x.pathname;
    } catch {
      return u;
    }
  };
  const productImages = [...[].concat(product?.image || []).map((i) => firstImage(i)), meta('og:image')].filter(Boolean);
  const clickedIsProduct = !clickedSrc || !alt || productImages.some((u) => key(u) === key(clickedSrc));

  return {
    isProductPage: !!product,
    isMainProduct: !!product && clickedIsProduct,
    title: product?.name || alt || meta('og:title') || document.title || null,
    clickedAlt: alt,
    imageUrl: abs(firstImage(product?.image) || meta('og:image')),
    price: offer.price || meta('product:price:amount') || meta('og:price:amount'),
    currency: offer.currency || meta('product:price:currency') || meta('og:price:currency'),
    brand: brand || meta('product:brand') || null,
  };
}
