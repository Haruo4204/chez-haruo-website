# Chez Haruo — Official Website

A full-stack, zero-dependency website for [Chez Haruo](https://github.com/Haruo4204/chez-haruo), a local-first Windows PC game launcher built with Rust and GPUI. The app itself is closed source; this website's code is public.

## What is included

### Frontend
- **Hero & Visual Identity**: Staged entrance animations, subtle 3D pointer tilt on the desktop preview, floating status chips, and the app's pixel arcade-cabinet logo (`favicon.svg`, `wordmark.svg`).
- **Interactive Library Playground**: Sample library demo (Steam, Epic, Riot, Local folders) with live search (`/` shortcut), source filter pills, status filters, Grid/Compact view toggle, sort order, favorite toggles, a Game Inspector panel, and pretend play sessions (Play / Stop with a timer), clearly labeled as a demo. The covers are the games' official ones, loaded from the Steam and Microsoft Store image servers; they belong to their owners and are not copied into this repository.
- **Screenshot Lightbox**: Click-to-zoom full-size inspection for `library.png`, `discover.png`, and `game.png`.
- **Live Release & Project Feed**: Displays GitHub stars, open issues, and the latest published release with direct asset download pills (`.exe` / `.zip` with file sizes) backed by `/api/project` and `/api/releases/latest`.
- **Keyboard Command Palette**: `Ctrl/Cmd + K` (or header Quick Jump button) with arrow-key navigation, live filtering, and single-key shortcuts (`F`, `L`, `R`, `P`, `A`, `S`, `G`).
- **Premium plans**: the three plans of the app (1, 7, and 30 days) and what they bring. No prices and no payment yet.
- **Private Feedback Form**: Category selection, character counter, minimum-length validation, and rate-limit feedback.

### Backend (`server.js`)
- Zero-dependency Node.js HTTP server (`node >= 20`).
- `GET / HEAD /api/health` — service health and uptime.
- `GET / HEAD /api/project` — cached GitHub repository metadata with in-flight request deduplication and stale-cache fallback.
- `GET / HEAD /api/releases/latest` — cached latest GitHub release and asset metadata.
- `POST /api/feedback` — validated feedback persisted atomically to a private JSON file (`0600` file mode, `0700` directory mode).
  - Body limit: 6 KB; message length: 15–2,000 characters; category allowlist (`suggestion`, `bug`, `other`); null-byte rejection; rate limit of 5 valid submissions per client per hour.
- Security headers: strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy`, and `Permissions-Policy`.
- Safe static file allowlist (`/index.html`, `/styles.css`, `/script.js`, `/favicon.svg`, `/wordmark.svg`), URL length limits, path traversal protection, request/header timeouts, and graceful shutdown (`SIGINT` / `SIGTERM`) that flushes pending feedback writes.

> **Privacy note:** Feedback records do not collect names or email addresses and are never exposed through any public endpoint. The rate limiter holds client socket addresses only in memory (never persisted or logged). When deployed behind a trusted reverse proxy, set `TRUST_PROXY=true` so the first `X-Forwarded-For` address is used; do not enable this unless direct public access to the Node process is blocked.

## Run locally

Requirements: **Node.js 20 or newer**. No `npm install` is needed.

On Windows, double-click `Start Website.cmd`. It picks a free port and opens the site in your browser. Or run it yourself:

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000).

For automatic server restarts during development:

```bash
npm run dev
```

Run syntax checks and backend integration tests:

```bash
npm run check
npm test
```

### Optional GitHub API token

The site works without a token, but GitHub's unauthenticated API has a lower rate limit (60 requests/hour). To raise it, set `GITHUB_TOKEN` in the server environment using a read-only token with public repository metadata access. Never expose it in frontend JavaScript or commit it to Git.

## Feedback storage in production

By default, feedback is written to `./data/feedback.json`. On hosts with ephemeral filesystems, mount a persistent volume and set `FEEDBACK_FILE`:

```bash
FEEDBACK_FILE=/var/data/feedback.json npm start
```

## Deploy with Docker

```bash
docker build -t chez-haruo-site .
docker run --rm -p 3000:3000 -v chez-haruo-feedback:/var/data chez-haruo-site
```

## Deploy on a Node host vs. Static hosting

### Node-capable hosting (Recommended)
Deploy as a Node web service (e.g., Render, Railway, Fly.io, or a VPS):
- **Build command**: none required (zero dependencies).
- **Start command**: `npm start`.
- **Health check path**: `/api/health`.
- **Node version**: `20+`.
- **Persistent disk**: mount a volume and set `FEEDBACK_FILE` (e.g. `/var/data/feedback.json`).
- **Environment**: optionally set `GITHUB_TOKEN`, and set `TRUST_PROXY=true` only behind a trusted reverse proxy.

### Static-only hosting (e.g. GitHub Pages)
Static hosts **cannot** run `server.js`, so `/api/project`, `/api/releases/latest`, and `POST /api/feedback` will not function there. If you only want a static landing page on GitHub Pages, either:
1. Host `server.js` separately on a Node host and point the static site to it, or
2. Remove the backend feedback form in favor of a direct link to [GitHub Issues](https://github.com/Haruo4204/chez-haruo/issues) and let the download buttons link directly to [GitHub Releases](https://github.com/Haruo4204/chez-haruo/releases/latest).

## Product accuracy notes

- The interactive library in `#playground` is **website demo data**; real game launching happens in the Chez Haruo Windows desktop app.
- Chez Haruo targets Windows 10/11, is built with Rust + GPUI (not Electron), supports Steam, Epic, GOG, Ubisoft, EA, Riot, Battle.net, Rockstar, Xbox, and arbitrary folders, requires no mandatory account, collects no analytics, and does not inject into games or provide an overlay.
