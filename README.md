# FinDash

FinDash is a privacy-first, local-first financial dashboard built as a pure client-side React + TypeScript app.
All user data lives strictly inside the browser's **IndexedDB** on the app's own origin — no accounts, no servers, no third-party tracking.

## Features

- Guided onboarding with a live privacy-maskable preview and optional sample dataset
- 7-step interactive guided tour (replayable from Settings or `?` shortcuts)
- Day-level wealth snapshots (`YYYY-MM-DD`) with carry-forward editing and one-off cash events
- Client-side money-weighted XIRR across the market portfolio and per-asset lenses
- Goal tracking with projections, expected return scenarios, and post-tax RSU/ESPP equity comparison
- Privacy mode (one-tap masking + optional auto-hide on window blur)
- Portable `v1` JSON export/import with automatic rolling safety backups inside IndexedDB
- Cross-tab sync via same-origin `BroadcastChannel`
- Strict CSP and security headers via `public/_headers`

## Stack

- React 18 + Vite 5 + TypeScript + Tailwind CSS + Chart.js
- Storage: IndexedDB (`findash` database: `workspace`, `appState`, `backups`)
- Hosting: Cloudflare Pages (static SPA with `public/_redirects` and `public/_headers`)

## Quick Start

```bash
npm install
npm run dev
```

## Scripts

```bash
npm run dev      # Start Vite dev server
npm test         # Run unit tests (Node strip-types runner)
npm run build    # Type-check and build production bundle to dist/
npm run preview  # Preview dist/ locally
```

## Deploying to Cloudflare Pages

- **Framework preset:** `Vite` (or `None`)
- **Root directory:** `/` (default)
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Environment variables:** none required (optional `NODE_VERSION=20` or `22`)
- **Recommended domain:** host on its own dedicated origin/subdomain (not a subpath of another app) so browser Same-Origin Policy isolates IndexedDB.
- Keep Cloudflare Web Analytics / Zaraz disabled so the app remains strictly zero-tracker under its `script-src 'self'` CSP.

## Data Schema & Privacy

Datasets are exported and imported as clean canonical `schemaVersion: 1` JSON (`meta`, `snapshots`, `career`, `plan`, `preferences`).
Back up your JSON periodically — clearing browser site data removes IndexedDB storage on that device.
