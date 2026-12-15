# Fuentes de código

Remotes y notas que alimentan Muvis Party. Al pinnear un commit de vendor, anotalo acá.

> **Agentes:** antes de inventar código, seguir [PLAN.md §0](../PLAN.md) — revisar estas repos (y otros OSS similares) primero.

## Remotes

| Nombre | URL | Qué traer |
|---|---|---|
| Kyoo | https://github.com/zoriya/Kyoo | Preferir solo `transcoder/` vía `scripts/sync-vendors.ps1` → `vendor/kyoo/transcoder` (gitignored). Runtime: imagen Docker |
| Jellyfin Desktop | https://github.com/jellyfin/jellyfin-desktop | Referencia mpv/bridge; notas en `vendor/notes/jellyfin-desktop.md` |
| IPTVnator | https://github.com/4gray/iptvnator | Cómo embeber mpv con `--wid` en un HWND propio |

## Commits pinneados

| Vendor | Commit / tag | Fecha | Notas |
|---|---|---|---|
| kyoo-transcoder | `5c1b130` (shallow, sparse `transcoder/`) | 2026-12-14 | Path local: `vendor/kyoo/transcoder` (no se publica). Runtime: `ghcr.io/zoriya/kyoo_transcoder:edge`. Fase 6: `GOCODER_HWACCEL` y bitrates de `videoquality.go` |
| jellyfin-desktop | _solo notas_ | | Ver `vendor/notes/jellyfin-desktop.md` |

## Licencias (recordatorio)

- Kyoo: GPL-3.0 — se usa la imagen Docker; el clone local es opcional para desarrollo. Ver [`NOTICE`](../NOTICE).
- Jellyfin Desktop: GPL — si se copia código nativo, respetar términos; preferir reimplementar ideas en Electron+mpv.
- Muvis Party: MIT.
