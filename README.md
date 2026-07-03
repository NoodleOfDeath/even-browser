# Even Browser

A web browser for [Even Realities](https://www.evenrealities.com/) G2 smart glasses that works like a **screen reader**. Instead of rendering pixels, it linearizes each page into an accessibility reading order and shows it as scrollable text on the glasses.

## Layout

The G2 display is split into two containers:

- **Web view** (top) — the current page rendered as a screen-reader-style reading order (headings, links, buttons, fields, prose). The focused element is marked with `▸`.
- **Ticker** (bottom, single line) — announces the currently selected element, e.g. `3/36  Link: House Democrats accuse…`.

## Gestures

| Gesture | Action |
| --- | --- |
| Scroll up / down | Move focus to the previous / next element |
| **Single tap** | Click / activate the focused element (follow link, press button, submit form) |
| **Double tap** | Open the menu: **View URL**, **Change URL…**, Reload, Back, Home, Run JS toggle, **Exit plugin** |

Because the glasses have no keyboard, text entry (URLs, form fields) happens on the phone: the Even App WebView shows a mirror of the glasses display plus an address bar and quick links.

## How it works

1. The page HTML is fetched on the phone, falling back through CORS proxies when a site blocks cross-origin reads.
2. It's loaded into an offscreen sandboxed `<iframe>` so the page's **own JavaScript actually runs**.
3. The resulting live DOM is walked into a linear accessibility tree ([`src/a11y.ts`](src/a11y.ts)).
4. A tap re-targets the live element so real event listeners fire.

## Develop

```bash
npm install
npm run dev      # serve at http://localhost:5173 (open in the Even App WebView, or a browser for the mirror)
npm run qr       # print a QR to load the dev server on-device
```

Loaded outside the Even App, the glasses bridge falls back to a no-op and you drive everything from the on-screen mirror + controls.

## Build & package

```bash
npm run build    # typecheck + static bundle into dist/
npm run pack      # build, then produce even-browser.ehpk for install
```

## Source map

| File | Responsibility |
| --- | --- |
| [`src/app.ts`](src/app.ts) | State machine: gestures → engine actions → rendered frames |
| [`src/engine.ts`](src/engine.ts) | Fetch, sandbox execution, navigation/history, element activation |
| [`src/a11y.ts`](src/a11y.ts) | DOM → accessibility reading order |
| [`src/render.ts`](src/render.ts) | Reading order → the two-container `Frame` (view + ticker) |
| [`src/glasses.ts`](src/glasses.ts) | Even Hub SDK bridge + gesture normalization |
| [`src/phone.ts`](src/phone.ts) | Phone-side UI (keyboard, mirror, controls) |
