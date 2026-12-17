import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeDataUrl, imageSize, sniffMime } from '../src/images.mjs';
import { isPrivateAddress, assertPublicUrl } from '../src/netguard.mjs';
import { normalizePoses } from '../src/poses.mjs';
import { decodeEntities, extractProduct } from '../src/product.mjs';
import { closestAspectRatio } from '../src/providers/prompts.mjs';
import { checkGarment, checkPhotoConsent } from '../src/safety.mjs';
import { makePng, pngDataUrl } from './helpers.mjs';

test('extractProduct reads schema.org Product JSON-LD inside @graph', () => {
  const html = `<html><head>
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[
      {"@type":"BreadcrumbList"},
      {"@type":["Product"],"name":"Linen Shirt &amp; Co","image":[{"@type":"ImageObject","url":"/media/shirt.jpg"}],
       "brand":"Maison","offers":[{"@type":"AggregateOffer","lowPrice":49.9,"priceCurrency":"EUR"}]}]}</script>
    <meta property="og:image" content="https://cdn.example.com/og.jpg"></head></html>`;
  const p = extractProduct(html, 'https://www.example.com/it/shirt-123');
  assert.equal(p.title, 'Linen Shirt & Co');
  assert.equal(p.imageUrl, 'https://www.example.com/media/shirt.jpg');
  assert.equal(p.price, '49.9');
  assert.equal(p.currency, 'EUR');
  assert.equal(p.brand, 'Maison');
  assert.equal(p.store, 'example.com');
});

test('extractProduct falls back to Open Graph tags and skips broken JSON-LD', () => {
  const html = `<head><script type="application/ld+json">{broken</script>
    <meta content="Denim Jacket" property="og:title">
    <meta property="og:image" content="//img.shop.com/a.webp?x=1&amp;y=2">
    <meta property="product:price:amount" content="89.00"><meta property="product:price:currency" content="USD"></head>`;
  const p = extractProduct(html, 'https://shop.com/p/1');
  assert.equal(p.title, 'Denim Jacket');
  assert.equal(p.imageUrl, 'https://img.shop.com/a.webp?x=1&y=2');
  assert.equal(p.price, '89.00');
  assert.equal(p.currency, 'USD');
});

test('decodeEntities handles named and numeric entities', () => {
  assert.equal(decodeEntities('Caf&eacute; &#233; &#x2014; &amp;'), 'Caf&eacute; é — &');
});

test('safety blocks underwear and swimwear, allows normal clothes', () => {
  assert.equal(checkGarment({ title: 'Wool overcoat' }).ok, true);
  assert.equal(checkGarment({ title: 'Slip dress in satin' }).ok, true);
  assert.equal(checkGarment({ title: 'Brabus cap' }).ok, true);
  assert.equal(checkGarment({ title: 'Lace bralette' }).ok, false);
  assert.equal(checkGarment({ pageUrl: 'https://shop.com/women/swimwear/bikini-top-1' }).ok, false);
  assert.equal(checkGarment({ title: 'Costume da bagno intero' }).ok, false);
  assert.equal(checkGarment({ title: 'Reggiseno push-up' }).ok, false);
  assert.equal(checkPhotoConsent({ isMe: true, isAdult: true }).ok, true);
  assert.equal(checkPhotoConsent({ isMe: true }).ok, false);
  assert.equal(checkPhotoConsent({ isMe: 'yes', isAdult: true }).ok, false);
});

test('netguard flags private and internal addresses', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '151.101.1.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
  // IPv4 inside IPv6, in the hex form that new URL() produces.
  for (const ip of ['::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:10.0.0.1', '::7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '0:0:0:0:0:0:0:1', 'fdaa::3']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  assert.equal(isPrivateAddress('::ffff:808:808'), false, 'a public IPv4 address stays public');
  await assert.rejects(assertPublicUrl('http://[::ffff:127.0.0.1]/x'));
  await assert.rejects(assertPublicUrl('http://127.0.0.1/x'));
  await assert.rejects(assertPublicUrl('http://[::1]/x'));
  await assert.rejects(assertPublicUrl('file:///etc/passwd'));
  await assert.rejects(assertPublicUrl('not a url'));
  await assertPublicUrl('http://127.0.0.1/x', { allowPrivate: true });
});

test('image helpers sniff types, read sizes and validate data URLs', () => {
  const png = makePng(30, 40);
  assert.equal(sniffMime(png), 'image/png');
  assert.deepEqual(imageSize(png), { width: 30, height: 40 });
  // Minimal JPEG header with an SOF0 segment: 640x480.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0, 0, 0, 0, 0, 0]);
  assert.equal(sniffMime(jpeg), 'image/jpeg');
  assert.deepEqual(imageSize(jpeg), { width: 640, height: 480 });
  assert.equal(decodeDataUrl(pngDataUrl(2, 2)).mime, 'image/png');
  assert.throws(() => decodeDataUrl('data:image/png;base64,' + Buffer.from('hello').toString('base64')), /not an image/);
  assert.throws(() => decodeDataUrl('data:image/gif;base64,' + Buffer.from('GIF89a......').toString('base64')), /GIF images are not supported/);
  assert.throws(() => decodeDataUrl('https://example.com/a.png'), /data URL/);
});

test('poses and aspect ratios', () => {
  assert.deepEqual(normalizePoses(), ['original']);
  assert.deepEqual(normalizePoses(['turn', 'turn', 'walk']), ['turn', 'walk']);
  assert.throws(() => normalizePoses(['handstand']), /Unknown pose/);
  assert.equal(closestAspectRatio({ width: 768, height: 1024 }), '3:4');
  assert.equal(closestAspectRatio({ width: 1080, height: 1920 }), '9:16');
  assert.equal(closestAspectRatio(null), null);
});
