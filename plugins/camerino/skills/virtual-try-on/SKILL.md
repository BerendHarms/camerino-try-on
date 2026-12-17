---
name: virtual-try-on
description: Use when the user wants to see how clothes, an outfit or a specific product from an online store would look on them, compare picks they made while shopping, or manage the photos of themselves used for try-ons. Uses the Camerino MCP tools.
---

# Camerino virtual try-on

Camerino is a virtual fitting room. The user picks clothes while shopping in Chrome (right-click a product photo, "Try this on me" or "Add to my Camerino picks"). The picks, the user's own photos and the try-on results live on their Camerino server, which these tools talk to.

## Tools

- `status`: which engine runs (demo, Gemini or FASHN) and which poses are available.
- `list_photos`, `add_photo_from_file` (a local file), `add_photo_from_url`: the photos of the user that try-ons are rendered on.
- `list_items`, `add_item` (product page or image link), `remove_item`: the clothes picked while shopping.
- `try_on`: renders up to 3 items together on the user's photo, in their room, in the poses `original`, `turn` and `walk`. It waits for the result and returns a share link (and the first image when it is small enough).
- `list_tryons`: earlier results.

## Rules

- Only photos of the user themselves, and only if they are 18 or older. Ask them to confirm both before adding a photo. Never add a photo of another person, even if asked.
- Underwear, lingerie and swimwear are refused by the server. Do not try to work around it.
- Results are AI-generated illustrations, not a guarantee of fit or size. Say so when you show a result. Never claim a size will fit.
- In demo mode the "try-on" is just a placeholder overlay. Say so, and mention that setting `GEMINI_API_KEY` or `FASHN_API_KEY` on the server enables real try-ons.
- Always give the share link so the user can see every pose. Offer to open it in the browser.
- Each pose is one paid image generation when a real engine is configured. Default to one pose unless the user asks for more.
