![are.na blocks new tab hero](image/Marquee%20promo%20tile.png)

# are.na blocks new tab

## Overview
This extension replaces the browser’s default new tab with a grid of random Are.na blocks sourced from your favourite channels. Out of the box it shows one block at a time pulled from the `ephemeral-visions` and `device-gadget` channels, and it keeps your existing bookmarks accessible with a scrollable strip and nested folder menus (overflowing items sit behind a `⋯` button).

## Installation

- **Chrome Web Store:** Visit the listing for “are.na blocks new tab” and click `Add to Chrome`.
- **Release packages:** Each GitHub Release includes unsigned Chrome and Firefox ZIP files.

## Development

The shared source is in `extension/`. Its manifest is the canonical Chrome manifest.

- **Chrome:** Open `chrome://extensions/`, enable *Developer mode*, choose *Load unpacked*, and select `extension/`.
- **Desktop Firefox 140+:** Run the packaging command below, open `about:debugging`, choose *This Firefox* then *Load Temporary Add-on*, and select `dist/firefox/manifest.json`.
- **Syntax check:** Run `node --check extension/scripts/<file>.js` for an individual module. The packaging script checks every JavaScript module automatically.
- **Firefox development:** After packaging, Mozilla's optional tooling can run the generated build with `web-ext run --source-dir dist/firefox`.

## Website

`website/` is the static page at abnt.lok.computer, served by Cloudflare Workers (`wrangler.jsonc`). It has no build step. `demo.js` runs the playable new tab; its pictures in `website/art/` are generated, and Are.na is asked only when a visitor loads a channel. The colour variables, fonts and `scroll.js` are the same as the extension's; change both together.

## Packaging

PowerShell 7 and Node.js are required. Generate both browser builds and root-correct unsigned ZIPs with:

```powershell
pwsh -File scripts/package-extension.ps1
```

The command safely recreates only `dist/chrome/`, `dist/firefox/`, and the versioned archives. For version `0.3.0`, it produces `dist/abnt-chrome-v0.3.0.zip` and `dist/abnt-firefox-v0.3.0.zip`. Everything under `dist/` is generated and ignored by Git.

## Using the New Tab
- Open a new tab to see a fresh block; the layout adapts automatically to the viewport and your display settings.
- Use the bookmark strip across the top to launch saved links or drill into folders. If the strip overflows the header, the `⋯` button reveals the hidden bookmarks in the same dropdown style as nested folders.
- The footer shows the current cache status message and links to the settings page. On the first launch the extension saves the default settings and immediately refreshes the cache so the grid is never blank.

## Settings Page
- **Content Sources:** Configure channel slugs, specific block IDs, and the block types (filters) to show. Blocks are cached in IndexedDB, and cache size, refresh timing, inspection, and storage budget controls are available in **Current random pool**.
- **Display:** Adjust block amount and size, theme (System, Light, Dark) and colour (Default, Soft, Cold, Warm), bar components, and supporting block information. Click **Save display settings** to apply without triggering a cache refresh.
- **Global actions:** Use **Reset to defaults** to load the out-of-box configuration into the form (Image/Text filters, default channels, one block, auto sizing).

## Screenshots

| light | dark |
| --- | --- |
| ![Block layout sample w1](image/small/w1.png) | ![Block layout sample b2](image/small/b2.png) |
| ![Block layout sample w3](image/small/w3.png) | ![Block layout sample b4](image/small/b4.png) |
| ![Block layout sample w5](image/small/w5.png) | ![Block layout sample b6](image/small/b6.png) |
| ![Block layout sample ws](image/small/ws.png) | ![Block layout sample bs](image/small/bs.png) |
