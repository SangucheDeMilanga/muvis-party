# Muvis Party

Watch party for **local** movies and series: host on your PC (Electron), viewers in the browser. **No VPS required.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## What it does

- Indexes folders on the host machine (movies + `SxxExx` series layout)
- Creates a PIN room; friends join from another browser on LAN or over the internet
- Syncs play / pause / seek for everyone
- Direct-plays MP4 H.264 + AAC; other formats (MKV, HEVC, …) go through a Kyoo HLS transcoder for viewers
- Optional **Share** toggle starts `cloudflared` so remote guests can join without port forwarding
- Optional native **mpv** player on the host (PGS subs, hwdec, passthrough)

## Requirements

- Windows host (primary target; LAN/dev scripts are PowerShell)
- [Node.js 20+](https://nodejs.org/)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) for transcoding (direct-play still works without it)
- Optional: [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/) for Share
- Optional: `winget install shinchiro.mpv` for the native host player

## Quick start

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
npm run build
npm run host
```

Or use `scripts/launch-host.ps1`. Installer: `npm run pack` → output in `apps/host/release`.

### LAN / internet

- Same LAN: use this PC’s IP on port `5173` (dev) or `8787` (launcher).
- Internet: install `cloudflared` on PATH, open the app, turn on **Share**. New rooms use a 6-digit PIN. Media/HLS require the room `streamToken`. Admin/library stays on `http://127.0.0.1:8788` and is not exposed by Share.

## Architecture (short)

| Piece | Role |
|---|---|
| `apps/server` | Party WebSocket, library API, HLS proxy, Share |
| `apps/web` | Viewer / host UI |
| `apps/host` | Electron shell |
| Kyoo gocoder (Docker) | Transcoder on `127.0.0.1:7666` |
| `packages/*` | Library index, sync, protocol |

Quality cap for HLS: 1080p / 8 Mbps (`MUVIS_MAX_HEIGHT`, `MUVIS_MAX_BITRATE`). If `nvidia-smi` works, the container prefers NVENC; otherwise CPU. Force with `MUVIS_HWACCEL=disabled|nvidia|vaapi|qsv`.

More detail: [`PLAN.md`](./PLAN.md), [`docs/PROTOCOL.md`](./docs/PROTOCOL.md), [`docs/SOURCES.md`](./docs/SOURCES.md).

## Tests

```powershell
npm test
```

## Known limits

- Host tooling and pack scripts target Windows first.
- Share depends on Cloudflare’s free quick tunnel (`cloudflared`).
- Incomplete features may still appear in `PLAN.md` checklists — treat unchecked items as not done.
- You must have the legal right to stream the files you host.

## Contributing / security

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`SECURITY.md`](./SECURITY.md).

## Credits

- [Kyoo](https://github.com/zoriya/Kyoo) — HLS transcoder (GPL-3; used via Docker image; see [`NOTICE`](./NOTICE))
- [Jellyfin Desktop](https://github.com/jellyfin/jellyfin-desktop) — native player ideas (reference only)

## License

MIT — see [`LICENSE`](./LICENSE). Third-party notices in [`NOTICE`](./NOTICE).
