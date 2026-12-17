import dns from 'node:dns';
import net from 'node:net';

// The server downloads images and product pages from URLs the user picked.
// Refuse anything that resolves to a private or internal address so a hosted
// server can't be used to probe its own network (SSRF).

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const PRIVATE_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
].map(([base, bits]) => [ipv4ToInt(base), bits]);

// The eight 16-bit groups of an IPv6 address, for any way of writing it.
function ipv6Groups(ip) {
  const plain = ip.split('%')[0].replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) =>
    [(a << 8) | b, (c << 8) | d].map((n) => n.toString(16)).join(':'),
  );
  const [head, tail] = plain.split('::').map((side) => (side ? side.split(':') : []));
  const gap = tail ? Array(8 - head.length - tail.length).fill('0') : [];
  return [...head, ...gap, ...(tail || [])].map((h) => parseInt(h, 16));
}

// Some IPv6 ranges carry an IPv4 address, and new URL() rewrites them to hex
// (::ffff:127.0.0.1 becomes ::ffff:7f00:1), so judge them by the IPv4 inside.
function embeddedIpv4(g) {
  const dotted = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  const zeros = (from, to) => g.slice(from, to).every((n) => n === 0);
  if (zeros(0, 5) && (g[5] === 0xffff || g[5] === 0)) return dotted(g[6], g[7]); // mapped, compatible, ::, ::1
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return dotted(g[6], g[7]); // NAT64
  if (g[0] === 0x2002) return dotted(g[1], g[2]); // 6to4
  return null;
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return PRIVATE_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (base & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const g = ipv6Groups(ip);
    const embedded = embeddedIpv4(g);
    if (embedded) return isPrivateAddress(embedded);
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
    if ((g[0] & 0xff00) === 0xff00) return true; // multicast
    return false;
  }
  return true;
}

const BLOCKED = 'That address is not reachable from the try-on server';

export async function assertPublicUrl(rawUrl, { allowPrivate = false } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https links are supported');
  }
  if (allowPrivate) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await dns.promises.lookup(host, { all: true })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error(BLOCKED);
  }
  return url;
}

// A dns.lookup for the connection itself. A name can resolve to a public
// address for the check above and to an internal one a moment later (DNS
// rebinding), so the address that is checked here is the one that is used.
// A literal IP address never gets here: only assertPublicUrl sees it.
export function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) return callback(new Error(BLOCKED));
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}
