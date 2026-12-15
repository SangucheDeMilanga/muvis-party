# Security Policy

## Supported versions

This project is pre-1.0. Security fixes land on the default branch.

## What to report

- Credential or secret leaks in the repo
- Auth / stream-token bypasses
- Path traversal outside `MUVIS_LIBRARY_ROOT`
- Remote code execution or dependency supply-chain issues that affect Muvis Party

## What not to report here

- Issues that only affect your local media files or DRM-protected content
- Generic Docker (dev-only transcoder) / cloudflared / mpv / PostgreSQL / FFmpeg bugs upstream (report to those projects)

## How to report

Open a [private security advisory](https://github.com/SangucheDeMilanga/muvis-party/security/advisories/new) if available, or email the maintainer via the GitHub profile linked to this repo. Do not open a public issue for exploitable vulnerabilities until a fix is ready.

## Hardening notes for hosts

- Keep Share off unless you intend to invite remote viewers.
- Admin / library controls stay on `127.0.0.1` (port 8788) and are not meant to be tunneled.
- Media and HLS routes require a room `streamToken`.
- Put only media you are willing to share under `MUVIS_LIBRARY_ROOT`.
