// Turns a context-menu click plus what extract-product.js found on the page
// into the "pick" the side panel sends to the server.
export function buildPick({ srcUrl, pageUrl, tabTitle, autoTry }, product = {}) {
  // Only borrow the page's product name and price if the click was on that product.
  const own = !!product.isMainProduct;
  return {
    id: crypto.randomUUID(),
    // Right-clicked image, or (page menu) the product photo the store declares.
    imageUrl: srcUrl || product.imageUrl || null,
    pageUrl,
    title: own ? product.title : product.clickedAlt || product.title || tabTitle || null,
    price: own ? product.price : null,
    currency: own ? product.currency : null,
    brand: own ? product.brand : null,
    fallbackImageUrl: product.imageUrl || null,
    autoTry: !!autoTry,
  };
}
