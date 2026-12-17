---
description: See a clothing item or outfit on yourself, in your own room (uses your Chrome picks or a product link)
argument-hint: "[product URL or item name] [poses: original, turn, walk]"
---

Help the user see clothes on themselves with the Camerino MCP tools.

Request: $ARGUMENTS

1. Call the Camerino `status` tool. If the server is not reachable, tell the user to start it (`cd fun/camerino/server && npm start`) and stop.
2. Call `list_photos`. If there are none, ask for the path to a full-body photo of themselves, standing in their room, in good light. Ask them to confirm it shows them and that they are 18 or older, then call `add_photo_from_file`. Never add photos of anyone else.
3. Decide what to try on:
   - If the request contains a link, call `add_item` with it (`image_url` if it points at an image file, otherwise `page_url`). If the store blocks it, suggest right-clicking the product photo in Chrome and choosing "Try this on me".
   - Otherwise call `list_items` and choose the picks that match the request. With no request, use the most recent pick. Up to 3 items can be combined into one outfit.
4. Call `try_on` with those item ids. Use the poses the user asked for; default to `["original"]`.
5. Report back in a few lines: what was tried on, the share link, and an offer to open it in the browser (`open <link>` on macOS, `xdg-open <link>` on Linux, `start <link>` on Windows). Say that the image is an AI-generated illustration of how it might look, not a guarantee of fit or size. If `status` showed demo mode, say the image is only a placeholder overlay until an AI key is set on the server.
