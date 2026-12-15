# Contributing to Muvis Party

Thanks for wanting to help. Keep changes focused and easy to review.

## Setup

Requirements:

- Node.js 20+
- npm
- Docker Desktop (for the Kyoo transcoder; direct-play works without it)
- Optional: [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/) for internet Share
- Optional: [mpv](https://mpv.io/) for the native host player

```powershell
git clone https://github.com/SangucheDeMilanga/muvis-party.git
cd muvis-party
copy .env.example .env
npm install
npm test
npm run dev
```

Open http://127.0.0.1:5173. Point `MUVIS_LIBRARY_ROOT` (or `media-default.txt`) at a folder with movies/series.

Optional vendor sources (not required to run):

```powershell
.\scripts\sync-vendors.ps1
```

## Pull requests

1. Open an issue first for larger features or behavior changes.
2. Keep PRs small and scoped.
3. Run `npm test` before opening the PR.
4. Do not commit secrets, `.env`, `data/`, builds, or personal media paths.
5. Match the existing style; no drive-by refactors.

## Project map

| Path | Role |
|---|---|
| `apps/server` | Party server, library API, HLS proxy, Share |
| `apps/web` | Browser UI |
| `apps/host` | Electron shell |
| `packages/library` | Local media index |
| `packages/sync` | Playback sync helpers |
| `packages/protocol` | Shared types / WS messages |
| `docs/` | Protocol and source notes |
| `PLAN.md` | Product / architecture plan |

## Reporting bugs

Use GitHub Issues. Include OS, Node version, whether Docker/Share/mpv were involved, and steps to reproduce.
