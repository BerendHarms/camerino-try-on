# Camerino: an AI fitting room for any online store

[![tests](https://github.com/BerendHarms/camerino-try-on/actions/workflows/test.yml/badge.svg)](https://github.com/BerendHarms/camerino-try-on/actions/workflows/test.yml)

*Camerino* is Italian for fitting room.

See a garment on a photo of yourself, in your own room, before you buy it. Drag a product photo from any store into the Chrome side panel, or right-click it and choose **Try this on me**. Camerino renders the garment on you in up to three poses, and it can combine items from different stores into one outfit. The same photos, picks and results are available in **Claude Code** through a plugin.

![Camerino side panel with a picked garment](docs/side-panel.png)

## How it fits together

```
 Chrome extension ──┐                       ┌── Gemini image model
 (drag, paste or    │   Camerino server     │
  right-click)      ├─► accounts · photos ──┼── FASHN try-on API
                    │   picks · try-on jobs │
 Claude Code plugin ┘   share pages         └── Demo overlay (no key needed)
 (MCP tools)            /api  and  /mcp
```

- **`server/`**: the try-on engine. Node.js 20+ with **no npm dependencies**. It has a REST API for the extension, an MCP endpoint for Claude, accounts, limits, image screening and share pages.
- **`extension/`**: the Chrome extension (Manifest V3). It reads a page only when you right-click on it, so it never asks for access to all websites.
- **`plugins/camerino/`**: the Claude Code plugin. A small MCP proxy adds photos from your computer, and a skill tells Claude the safety rules.

## Run it yourself

You need Node.js 20 or newer and Chrome 116 or newer.

**1. Start the server**

```bash
cd server
npm start
```

It prints an address (`http://localhost:8787`) and a token. Without an AI key it runs in **demo mode**: it pastes the garment on top of your photo and labels the result as a demo.

**2. Load the extension**

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Open the side panel. Under **Advanced**, enter your server address and token, then click **Connect with token**. If you leave the address empty, the extension uses the hosted service.
4. Click **+ Add photo** and add a full-body photo of yourself.
5. Drag a product photo into the panel and click **Try on**.

**3. Add the Claude Code plugin (optional)**

```
/plugin marketplace add BerendHarms/camerino-try-on
/plugin install camerino@camerino
```

Then try `/camerino:add-photo ~/Pictures/me.jpg` and `/camerino:try-on`, or ask: *"Try the two things I picked earlier on me together, walking."*

## AI engines

Set a key before `npm start`. The server selects the engine.

| Engine | Variable | What you get | Status |
|---|---|---|---|
| Google Gemini image model | `GEMINI_API_KEY` | Outfits of up to 3 items, three poses | Used by the hosted service |
| FASHN try-on | `FASHN_API_KEY` | The original pose, one garment after the other | Tested with mocked responses only |
| Both | both keys | FASHN renders the outfit, Gemini adds the poses | Tested with mocked responses only |
| Demo | none | A labelled overlay, to test the flow | Works offline |

## Safety and privacy by design

Try-on tools can be misused to make intimate images of people, so consent and refusals were part of the first version.

- **Consent:** each photo needs a confirmation that it shows you and that you are 18 or older. The server refuses a photo without both.
- **No underwear, lingerie or swimwear:** a keyword filter (English and Italian) refuses these items.
- **Image screening:** with a Gemini key, every upload is checked for nudity, possible minors and intimate wear before it is stored. If the check cannot run, the image is refused.
- **Honest labels:** results are marked as AI-generated. Every page says that the image does not show fit or size.
- **Less data:** the extension resizes photos and removes their metadata, including GPS location. Users can delete a photo, all data or the account.
- **Accounts:** passwords are stored as scrypt hashes and session tokens as SHA-256 hashes. Sign-in and sign-up have rate limits.
- **Cost control:** each user has a daily limit for images and for uploads, and the operator can set a daily image cap for all users together.
- **Server-side downloads:** the server checks each address and each redirect, and refuses private and internal addresses.

## Development

```bash
cd server
npm test
```

The tests cover the API, accounts, limits, screening, the MCP endpoint, the plugin proxy and the address checks. The AI providers are mocked.

| Variable | Default | Purpose |
|---|---|---|
| `CAMERINO_PORT` / `PORT` | `8787` | Port |
| `CAMERINO_HOST` | `127.0.0.1` | Interface to bind (`0.0.0.0` when hosted) |
| `CAMERINO_PUBLIC_URL` | `http://localhost:PORT` | Address used in share links |
| `CAMERINO_DATA_DIR` | `~/.camerino` | Where photos, picks, results and tokens live |
| `CAMERINO_SIGNUP` | `closed` | `open` lets people create an account |
| `CAMERINO_SIGNUP_CODE` | none | Invite code for a closed beta |
| `CAMERINO_USER_DAILY_IMAGES` | `10` | Try-on images per user per day |
| `CAMERINO_USER_DAILY_UPLOADS` | `60` | Photos and items that a user can add in 24 hours |
| `CAMERINO_GLOBAL_DAILY_IMAGES` | `0` (no cap) | Try-on images per day for all users together |
| `CAMERINO_OPERATOR_NAME`, `CAMERINO_CONTACT_EMAIL` | none | Shown on `/privacy` and `/terms` |

`server/Dockerfile` and `server/fly.toml` are the hosting setup. `server/src/config.mjs` lists every variable.

## Design decisions

- **No npm dependencies on the server.** It handles photos of people, so I want to be able to read all the code that touches them. The cost is more of my own code, for example for routing and limits.
- **One server for two clients.** The extension and Claude Code use the same accounts, limits and safety checks. A rule exists once, so a client cannot skip it.
- **Refuse when unsure.** If the image check cannot run, the upload is refused. This costs a good upload now and then.
- **Read a page only on a click.** The extension uses `activeTab` and not access to all websites. The price is that it cannot find products by itself.

## Known limits

- **No fit or size advice.** The image shows how a garment might look, not whether it fits.
- **Desktop only.** Chrome extensions do not run on phones.
- **Small scale.** Data lives in JSON files on one machine. That is enough for a beta, not for many users.
- **Some stores block downloads** of their images. Drag the image or paste a screenshot instead.

## Status and roadmap

I started Camerino in October 2026 and run it as a hosted beta. [`ROADMAP.md`](ROADMAP.md) lists what comes next. I build it with Claude Code. The public history is short, because this repository is a clean export of a private one that also holds market research.

## License

Copyright © 2026 Berend Harms. All rights reserved. You may read the code; ask before you reuse it.
