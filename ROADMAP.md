# Roadmap

Camerino is a hosted beta that one person builds. The first version is from October 2026. This list says what comes next, in this order, and how I will know that each item is done.

## Next

### 1. Usage statistics that respect privacy (in progress)
I want to know if people come back, without knowing what they look at.
- Count sign-ups, active accounts, returning accounts and try-ons per day.
- Never record pages, items or images.
- **Done when** the operator can read the last 30 days from one protected endpoint, and the tests cover an account from before the counters existed.

### 2. Storage in SQLite
Data lives in JSON files, and the upload and sign-in limits live in memory. A restart resets those limits.
- Move accounts, items, jobs and limits to SQLite. Images stay as files.
- Keep the server free of npm dependencies.
- **Done when** existing data moves over without loss, a limit survives a restart, and a failed migration leaves the old files usable.

### 3. Browser tests for the extension
The server has tests, the extension has none.
- Load the extension in a real Chrome and run the main flow against a local test store: sign in, add a photo, drag an item, get a result.
- **Done when** this flow runs on every push.

### 4. Check the result before the user sees it
Image models sometimes change the person, the colour or the garment.
- Compare each result with the original photo and the product photo, and retry once if the check fails.
- **Done when** a labelled set of good and bad results shows how often the check is right, including false alarms.

### 5. Compare the AI engines
Gemini runs in the hosted service. FASHN is tested with mocked responses only.
- Run the same photos and garments through both, and score likeness, garment accuracy, time and price.
- **Done when** the choice of engine per garment type comes from those scores.

## Later
- A phone version. Chrome extensions do not run on phones, and people shop there.
- Release in the Chrome Web Store.

## Not planned
- **Fit or size advice.** An image cannot show it, and the app says so.
- **Underwear, lingerie and swimwear.** The risk of misuse is too high.
