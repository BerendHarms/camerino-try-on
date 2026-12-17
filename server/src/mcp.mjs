// Model Context Protocol endpoint (JSON-RPC 2.0) so Claude can see the items
// you picked in Chrome, manage your photos and run try-ons. Served statelessly
// over Streamable HTTP at /mcp; the Claude Code plugin reaches it through a
// small stdio proxy that adds local-file uploads.

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'camerino', version: '0.1.0' };
export const INSTRUCTIONS =
  'Camerino is a virtual fitting room. The user picks clothes in Chrome with the Camerino extension; they show up in list_items. ' +
  'Use try_on to render them on a photo of the user (list_photos). Only photos of the user themselves, age 18+. ' +
  'Results are AI-generated illustrations, not a guarantee of fit or size: say so. Always give the user the share link so they can see the images.';

// Image results count toward Claude Code's MCP output cap (25k tokens by
// default), so inline only the first image and only if it is modest; the share
// link always has every pose.
const MAX_INLINE_IMAGE_BYTES = 1_500_000;

const TOOLS = [
  {
    name: 'status',
    description: 'Show which try-on engine is active (demo, Gemini or FASHN), which poses are available and how many photos, items and try-ons are stored.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_photos',
    description: 'List the photos of the user that try-ons are rendered on. The primary photo is used by default.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_photo_from_url',
    description:
      'Add a photo of the user from a public image URL. Only for photos of the user themselves; ask them to confirm it is them and that they are 18 or older before calling.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Direct link to a JPEG, PNG or WebP image' },
        label: { type: 'string', description: 'Short label, e.g. "Full body, living room"' },
        is_me: { type: 'boolean', description: 'The user confirmed the photo shows themselves' },
        is_adult: { type: 'boolean', description: 'The user confirmed they are 18 or older' },
      },
      required: ['url', 'is_me', 'is_adult'],
    },
  },
  {
    name: 'list_items',
    description: 'List the clothing items the user picked while shopping (newest first), with store, price and product link.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_item',
    description:
      'Add a clothing item from a product page URL (the server reads the product photo from the page) or from a direct image URL. Some stores block this; the Chrome extension always works.',
    inputSchema: {
      type: 'object',
      properties: {
        page_url: { type: 'string', description: 'Product page URL' },
        image_url: { type: 'string', description: 'Direct product image URL (optional if page_url is given)' },
        title: { type: 'string', description: 'Product name, if known' },
      },
    },
  },
  {
    name: 'remove_item',
    description: 'Remove a picked item.',
    inputSchema: { type: 'object', properties: { item_id: { type: 'string' } }, required: ['item_id'] },
    annotations: { destructiveHint: true },
  },
  {
    name: 'try_on',
    description:
      'Render the user wearing one or more picked items (up to 3, e.g. a top and trousers from different stores), in their own room. ' +
      'Waits for the result and returns the image(s) plus a share link. Poses: "original" (as photographed), "turn" (side turn), "walk" (walking).',
    inputSchema: {
      type: 'object',
      properties: {
        item_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Item ids from list_items. Defaults to the most recently picked item.',
        },
        photo_id: { type: 'string', description: 'Photo id from list_photos. Defaults to the primary photo.' },
        poses: {
          type: 'array',
          items: { type: 'string', enum: ['original', 'turn', 'walk'] },
          description: 'Defaults to ["original"]. Each extra pose costs one more image generation.',
        },
      },
    },
  },
  {
    name: 'list_tryons',
    description: 'List recent try-on results with their status and share links.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'Default 10' } } },
    annotations: { readOnlyHint: true },
  },
];

const text = (value) => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) });

function describeTryon(t) {
  const items = t.items.map((i) => `${i.title || 'item'}${i.store ? ` (${i.store})` : ''}`).join(' + ');
  const lines = [`Try-on ${t.id}: ${t.status}${t.error ? ` (${t.error})` : ''}`, `Items: ${items}`, `See it: ${t.shareUrl}`];
  for (const r of t.results) lines.push(`- ${r.label}: ${r.error ? `failed (${r.error})` : 'ready'}`);
  if (t.provider === 'demo') {
    lines.push('Note: the server runs in DEMO mode (no AI key set), so images are a simple overlay, not a real try-on.');
  } else {
    lines.push('These are AI-generated illustrations, not a guarantee of fit or size.');
  }
  return lines.join('\n');
}

export function createMcpHandler({ service }) {
  const handlers = {
    status: () => [text(service.status())],
    list_photos: () => [text(service.listPhotos())],
    add_photo_from_url: async (args) => [
      text(
        await service.addPhotoFromUrl({
          url: args.url,
          label: args.label,
          isMe: args.is_me,
          isAdult: args.is_adult,
        }),
      ),
    ],
    list_items: () => [text(service.listItems())],
    add_item: async (args) => {
      const item = args.image_url
        ? await service.addItem({ imageUrl: args.image_url, pageUrl: args.page_url, title: args.title, source: 'mcp' })
        : args.page_url
          ? await service.addItemFromPage(args.page_url)
          : (() => {
              throw new Error('Give page_url or image_url');
            })();
      return [text(item)];
    },
    remove_item: (args) => [text(service.deleteItem(args.item_id))],
    try_on: async (args) => {
      const started = service.createTryon({ photoId: args.photo_id, itemIds: args.item_ids, poses: args.poses });
      const t = await service.waitForTryon(started.id);
      const content = [text(describeTryon(t))];
      const n = t.results.findIndex((r) => !r.error && /^image\/(png|jpeg|webp)$/.test(r.mime));
      if (n !== -1) {
        const img = service.tryonImage(t.id, n);
        if (img.buf.length <= MAX_INLINE_IMAGE_BYTES) {
          content.push({ type: 'image', data: img.buf.toString('base64'), mimeType: img.mime });
        }
      }
      return content;
    },
    list_tryons: (args) => {
      const list = service.listTryons().slice(0, Math.max(1, Math.min(50, Number(args.limit) || 10)));
      return [text(list.length ? list.map(describeTryon).join('\n\n') : 'No try-ons yet.')];
    },
  };

  async function callTool(name, args) {
    const handler = handlers[name];
    if (!handler) return { content: [text(`Unknown tool: ${name}`)], isError: true };
    try {
      return { content: await handler(args || {}) };
    } catch (e) {
      return { content: [text(e.message)], isError: true };
    }
  }

  // Returns the JSON-RPC response for a request, or null for notifications.
  async function handleMessage(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      if (msg && msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) return null;
      return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const isNotification = msg.id === undefined || msg.id === null;
    const reply = (result) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });

    switch (msg.method) {
      case 'initialize': {
        const requested = msg.params?.protocolVersion;
        return reply({
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS });
      case 'tools/call': {
        const { name, arguments: args } = msg.params || {};
        if (typeof name !== 'string') return fail(-32602, 'Missing tool name');
        return reply(await callTool(name, args));
      }
      case 'resources/list':
        return reply({ resources: [] });
      case 'prompts/list':
        return reply({ prompts: [] });
      default:
        if (msg.method.startsWith('notifications/')) return null;
        return fail(-32601, `Method not found: ${msg.method}`);
    }
  }

  return { handleMessage, tools: TOOLS };
}
