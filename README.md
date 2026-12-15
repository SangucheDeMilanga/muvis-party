# Muvis Party

Watch party for **local** movies and series: host on your PC (Electron), viewers in the browser. **No VPS required.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## What it does

- Indexes folders on the host machine (movies + `SxxExx` series layout)
- Creates a PIN room; friends join from another browser on LAN or over the internet
- Syncs play / pause / seek for everyone
- Direct-plays MP4 H.264 + AAC; other formats (MKV, HEVC, …) go through a Kyoo HLS transcoder for viewers
- Optional **Share** toggle starts a bundled `cloudflared` tunnel so remote guests can join without port forwarding
- Optional native **mpv** player on the host (PGS subs, hwdec, passthrough)

## End users (release)

Install **Muvis Party Setup.exe** (`npm run pack` → `apps/host/release`). You get a desktop shortcut. Open the app — no Docker, no separate cloudflared install.

Build the installer (maintainers):

```powershell
npm install
npm run bundle:runtime   # gocoder + ffmpeg + postgres + cloudflared → apps/host/build/
npm run pack
```

## Developers

- Windows host (primary target; LAN/dev scripts are PowerShell)
- [Node.js 20+](https://nodejs.org/)
- For local transcoder without a prior `bundle:runtime`: [Docker Desktop](https://www.docker.com/products/docker-desktop/) (dev only; set `MUVIS_TRANSCODER=docker` or rely on auto-fallback when native binaries are missing)
- Optional: `winget install shinchiro.mpv` for the native host player

```powershell
git clone https://github.com/SangucheDeMilanga/muvis-party.git
cd muvis-party
copy .env.example .env
npm install
npm run dev
```

Open http://127.0.0.1:5173 in two browsers. One creates the room and picks a title; the other joins with the PIN.

Point the library at your media:

1. Set `MUVIS_LIBRARY_ROOT` to the parent folder you allow indexing under (default: `%USERPROFILE%\Videos`), **or**
2. Edit [`media-default.txt`](./media-default.txt) with one absolute path per line (e.g. `...\Movies` and `...\Series`).

Optional TMDB posters / Spanish overview while scanning: set `MUVIS_TMDB_API_KEY` in `.env` (see [`.env.example`](./.env.example)).

### Electron host (built UI + Share)

```powershell
npm run bundle:runtime   # once (or after cleaning apps/host/build)
npm run build
npm run host
```

Or use `scripts/launch-host.ps1`. Installer: `npm run pack`.

### LAN / internet

- Same LAN: use this PC’s IP on port `5173` (dev) or `8787` (launcher).
- Internet: open the app, turn on **Share** (bundled `cloudflared` in release; PATH binary also works in dev). New rooms use a 6-digit PIN. Media/HLS require the room `streamToken`. Admin/library stays on `http://127.0.0.1:8788` and is not exposed by Share.

## Architecture (short)

| Piece | Role |
|---|---|
| `apps/server` | Party WebSocket, library API, HLS proxy, Share |
| `apps/web` | Viewer / host UI |
| `apps/host` | Electron shell + NSIS installer |
| Kyoo gocoder (native bundle; Docker optional for dev) | Transcoder on `127.0.0.1:7666` |
| `packages/*` | Library index, sync, protocol |

Quality cap for HLS: 1080p / 8 Mbps (`MUVIS_MAX_HEIGHT`, `MUVIS_MAX_BITRATE`). Prefer NVENC when available; force with `MUVIS_HWACCEL=disabled|nvidia|vaapi|qsv`.

More detail: [`PLAN.md`](./PLAN.md), [`docs/PROTOCOL.md`](./docs/PROTOCOL.md), [`docs/SOURCES.md`](./docs/SOURCES.md).

## Tests

```powershell
npm test
```

## Known limits

- Host tooling and pack scripts target Windows first.
- Share uses Cloudflare’s free quick tunnel (`cloudflared`).
- Incomplete features may still appear in `PLAN.md` checklists — treat unchecked items as not done.
- You must have the legal right to stream the files you host.

## Contributing / security

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`SECURITY.md`](./SECURITY.md).

## Credits

- [Kyoo](https://github.com/zoriya/Kyoo) — HLS transcoder (GPL-3; redistributed as a bundled binary in the installer; see [`NOTICE`](./NOTICE))
- [Jellyfin Desktop](https://github.com/jellyfin/jellyfin-desktop) — native player ideas (reference only)

## License

MIT — see [`LICENSE`](./LICENSE). Third-party notices in [`NOTICE`](./NOTICE).
