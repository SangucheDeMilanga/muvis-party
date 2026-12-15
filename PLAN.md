# Muvis Party — plan desde cero

Watch party de películas/series **locales**: el host corre en su PC, los viewers miran en el browser por internet.

Este documento es la fuente de verdad del proyecto nuevo. El código viejo de `raveown` no se “parchea”: se **extrae** lo útil y se reescribe acá.

---

## 0. Instrucciones para agentes (obligatorio)

**Antes de inventar código nuevo** para cualquier feature, bugfix o fase de este plan, el agente **debe** buscar e inspeccionar soluciones existentes. No arrancar de cero por default.

### Orden de búsqueda

1. **Repos documentadas** (commits en [`docs/SOURCES.md`](docs/SOURCES.md)):
   - **Piwi / RaveOwn** — bibliotecas locales privadas usadas como cantera de ideas (no publicadas). Preferir patrones ya portados en este repo + Kyoo/Jellyfin OSS.
   - **Kyoo** — transcoder HLS, MediaInfo, audio/subs en stream  
     `vendor/kyoo/` (clone local opcional) y https://github.com/zoriya/Kyoo
   - **Jellyfin Desktop** (y Jellyfin Server si el problema es de media server) — player nativo, mpv, clientes  
     https://github.com/jellyfin/jellyfin-desktop · notas en `vendor/notes/jellyfin-desktop.md`
2. **Otros open source** con el mismo problema o uno parecido (ej. Jellyfin Server, Emby/Jellyfin clients, Plex-like OSS, `mpv`/`mpv.js`, `hls.js` demos, Syncplay, Teleparty-like, bibliotecas de naming TVDB/TMDB, extractores de subs, etc.). Buscar en GitHub/docs; leer el approach, no solo el README.
3. **Recién entonces** implementar en `muvis-party`: portar / adaptar lo que sirva, o escribir código nuevo si ninguna base encaja — y anotar en el PR/chat **qué se miró** y **por qué no se reutilizó** (si aplica).

### Reglas

- Preferir **extraer y adaptar** (licencias mediante) antes que reimplementar de memoria.
- Si el plan de una fase ya nombra un archivo/módulo de origen, abrirlo **antes** de codear.
- Código nuevo vive solo en `muvis-party`. Las otras repos son cantera/referencia, no se “parchean” como producto.
- Al traer ideas de un repo nuevo (fuera de SOURCES), agregarlo a `docs/SOURCES.md` con URL y para qué se usó.

---

## 1. Objetivo de producto

| Rol | App | Qué hace |
|---|---|---|
| **Host** | Electron en la PC | Biblioteca de archivos locales, crea la party, controla play/pausa/seek, streamea video, abre tunnel público |
| **Viewer** | Browser (web) | Entra con PIN/link, recibe HLS, sync + chat + voz. Cero instalación |

Restricciones:

- Sin Netflix/Disney/extensiones DRM.
- Los bytes del video salen **siempre** del disco del host.
- Sync de sala (reloj, buffering, host-only) independiente del transcoder.

---

## 2. Por qué una carpeta nueva

El pivot en `raveown` mezcló YouTube/extensión + un HLS casero. Quedó frágil y **no** aprovecha Kyoo/Jellyfin de verdad.

`muvis-party` arranca limpio con estas bases:

| Fuente | Path / URL | Qué aportamos |
|---|---|---|
| **Kyoo** | https://github.com/zoriya/Kyoo | Transcoder HLS (`transcoder/` / gocoder), ideas de scanner + metadata, master playlist multi-calidad |
| **Jellyfin Desktop** | https://github.com/jellyfin/jellyfin-desktop | Pipeline de playback nativo (libmpv), UX de cliente media-center, hardware decode — **referencia para el player del host** |
| **Piwi / RaveOwn** | cantera local (no publicada) | Ideas de biblioteca, party WS, sync — ya portadas/adaptadas acá |

Mediateca default del host: `%USERPROFILE%\Videos` (override con `MUVIS_LIBRARY_ROOT`). Layout sugerido: `Movies\` / `Series\` (o `Peliculas\` / `Series\`).

---

## 3. Arquitectura elegida (concreta)

No montamos Kyoo completo (Postgres ×4 + Traefik + Auth + Expo). Eso es un NAS self-hosted, no un “doble clic y party”.

Sí tomamos **el corazón de streaming de Kyoo** y lo envolvemos.

```mermaid
flowchart LR
  subgraph hostPC [Host_PC]
    Electron[Electron_Shell]
    Party[Party_Server_WS]
    Lib[Library_Index]
    Gocoder[Kyoo_Transcoder_gocoder]
    Disk[(Series_y_Pelis)]
    Electron --> Party
    Electron --> Lib
    Lib --> Disk
    Party --> Gocoder
    Gocoder --> Disk
    Tunnel[cloudflared]
    Party --> Tunnel
  end

  subgraph viewers [Viewers_Browser]
    Web[Web_Client_hls_js]
  end

  Tunnel --> Web
  Web -->|WS_sync_chat_voice| Party
  Web -->|HLS_segments| Gocoder
```

### Capas

1. **`apps/host`** — Electron (Piwi-style shell). Ventana = UI web local. IPC: elegir carpetas, estado del tunnel, abrir logs.
2. **`apps/server`** — Node/TS: party (RaveOwn), API biblioteca, proxy/auth liviana hacia el transcoder, static del client.
3. **`apps/web`** — React: lobby PIN, sala, player HLS, chat/voz, biblioteca (solo host).
4. **`vendor/kyoo-transcoder`** — submodule o subtree del directorio `transcoder/` de Kyoo (Go). Proceso aparte; el server le pide `master.m3u8` / segmentos.
5. **`packages/sync`** — reloj de playback (extraído de RaveOwn `playbackSync`) compartido web/server.
6. **`packages/library`** — indexado in-place (Piwi + convenciones Kyoo/Jellyfin naming).

### Playback

| Cliente | Motor | Motivo |
|---|---|---|
| Viewers (web) | `hls.js` → HLS del gocoder | Sin instalar nada |
| Host (Electron) | Misma UI web **o** (fase 2) superficie mpv inspirada en jellyfin-desktop | Host también puede usar HLS al inicio; mpv después para codecs difíciles en la UI nativa |

Direct-play (Range HTTP) solo cuando ffprobe diga H.264+AAC en MP4; si no, HLS.

### Internet (opcional, local-first)

**Todo corre en la PC del host.** No hace falta VPS. El video siempre sale del disco local.

| Modo | Quién entra | Cómo |
|---|---|---|
| **Local / LAN** (default) | Misma PC o red | `http://127.0.0.1:PORT` o IP LAN + PIN |
| **Compartir** (interruptor) | Internet (4G, etc.) | Host enciende Share → `cloudflared tunnel --url http://127.0.0.1:PORT` |

Contrato Share:

- OFF por defecto. ON arranca cloudflared; OFF o cerrar Electron lo mata.
- Un solo origen público: UI + WS + proxy HLS. Transcoder y Postgres quedan en localhost.
- Media/HLS exigen `streamToken` de sala. Biblioteca y el toggle Share viven en `127.0.0.1:8788` y ese puerto no entra al tunnel. cloudflared habla con el server por loopback, así que un chequeo de “solo localhost” en el puerto público no alcanza.
- Roots indexables = allowlist (`MUVIS_LIBRARY_ROOT` + carpetas que el host aprueba en local).
- Con Share ON, salas nuevas usan PIN de 6 dígitos; rate limit también en `GET /api/rooms/:pin`.
- VPS: no requerido. Queda opcional a futuro (p.ej. LiveKit self-hosted para voz), nunca para streamear el disco.

---

## 4. Qué se copia / adapta de cada repo (contrato)

### De Kyoo (prioridad alta)

- Lógica y, si es viable, **binario/servicio** `transcoder` (gocoder):
  - master playlist con calidades
  - remux vs transcode
  - compartir un encode entre varios clients
  - seek / segmentos on-demand (no “ffmpeg el archivo entero y rezar”)
- Naming / matching de episodios (scanner) como **referencia**; la primera versión del index puede ser la de Piwi mejorada.

No traemos de entrada: Keibi auth, front Expo, Helm, multi-DB.

### De Jellyfin Desktop (prioridad media — fase 2)

- Cómo enganchan **libmpv** bajo una UI web (bridge JS ↔ nativo).
- Hardware decode / passthrough como meta del player host.
- No traemos Qt/QML entero: Electron + mpv (p.ej. `mpv.js` / `electron-mpv`) con las mismas ideas.

### De Piwi (prioridad alta — biblioteca)

- `scanFolder`, `parseEpisode`, TMDB posters, shape movie/series/episodes.
- Import **in-place** (no copy/move a AppData).
- Preferencias y layout mental Netflix-like (adaptado al design SANGU).

### De RaveOwn (prioridad alta — party)

- Protocolo WS: create/join PIN, host-only, `local_state` (o renombrado `playback_state`), seq/playAt, buffering pause.
- Chat, reactions, kick/transfer.
- Voz LiveKit opcional + mesh fallback.
- **No** traemos: extensión Chrome streaming, Android WebView Netflix, YouTube como modo principal.

---

## 5. Estructura de carpetas (target)

```
muvis-party/
  PLAN.md                 ← este archivo
  README.md
  docs/
    SOURCES.md            ← links + commits pinneados de vendors
    PROTOCOL.md           ← mensajes WS (cuando exista)
  apps/
    host/                 ← Electron
    server/               ← Express + WS + library API
    web/                  ← React viewers + host UI
  packages/
    sync/                 ← playback clock
    library/              ← scan/index shared
  vendor/
    kyoo-transcoder/      ← git submodule (Kyoo transcoder only)
    notes/
      jellyfin-desktop.md ← extractos / decisiones (no clone completo al inicio)
  scripts/
    launch.ps1            ← acceso rápido → mediateca (MUVIS_LIBRARY_ROOT)
    sync-vendors.ps1
  media-default.txt       ← path default de biblioteca
```

---

## 6. Fases de implementación

### Fase 0 — Repo vacío útil (esta entrega)

- [x] Carpeta `muvis-party`
- [x] `PLAN.md` + `docs/SOURCES.md` + skeleton
- [x] Init git, `.gitignore`
- [x] Clone sparse de Kyoo → `vendor/kyoo/transcoder` (`scripts/sync-vendors.ps1`)
- [x] Notas Jellyfin Desktop en `vendor/notes/`
- [ ] Primer commit cuando lo pidas
- [x] Scaffold workspaces `apps/*` + `packages/*` (arranque Fase 1)

### Fase 1 — Party + biblioteca sin transcoder “pro”

- [x] Port library (Piwi in-place) + API
- [x] Port rooms/sync (RaveOwn) con modo `local` únicamente
- [x] Web: lobby + sala + `<video>` direct-play Range
- [x] Electron shell que levanta server
- [x] Index default vía `media-default.txt` / `MUVIS_LIBRARY_ROOT` (Movies + Series)
- [x] Verify: 2 browsers LAN, misma peli MP4 H.264, sync play/pause

### Fase 2 — Kyoo transcoder cableado

- [x] Correr gocoder (imagen `ghcr.io/zoriya/kyoo_transcoder:edge` + Postgres, `docker-compose.transcoder.yml`)
- [x] Server proxy `/api/hls/:key/...` → gocoder. MP4 H.264 sigue en direct-play
- [x] Web: `hls.js` + master multi-calidad
- [x] Verify: MKV/HEVC se ve en Chrome del viewer; 2 clients comparten encode

### Fase 3 — Internet party (local-first + Share seguro)

- [x] Contrato local-first documentado: VPS no requerido; Share ON/OFF
- [x] Auth de stream (`streamToken` en `/api/media` y `/api/hls`)
- [x] Biblioteca mutate + lectura admin solo en `127.0.0.1:8788` (fuera del tunnel); roots bajo allowlist
- [x] Toggle Share (cloudflared one-click); kill al cerrar Electron / stop Share
- [x] PIN 6 dígitos con Share ON + rate limit de enumeración de salas
- [x] Launcher en la mediateca (`Muvis Party.bat` → `scripts/launch-host.ps1`)
- [ ] Verify en el celular: 4G abre el link con Share ON; Share OFF corta; fuera del allowlist no sale

### Fase 4 — Pistas de audio / subtítulos + preferencias (MKV-first)

Contexto de biblioteca real: la mayoría de series/pelis están en **`.mkv` con varias pistas de audio y subtítulos embebidos** en el mismo archivo (no sidecars). El path feliz es HLS vía gocoder (ya lista multi-audio en el master; metadata de subs internos vía MediaInfo). Direct-play casi no aplica a estos MKV.

- [x] Inventario por ffprobe (índices alineados con gocoder) + sidecars. Idioma corto. PGS listado como no soportado en el browser
- [x] Idioma: tag → keywords de título/archivo → texto de subs cacheado. Whisper de audio no corre en el play
- [x] Prefs en `prefs.json` por serie (`itemId` de la serie) o película, y global, separadas por browser
- [x] Player: menú Audio/Subs, indicador de preferencia vs default, cambio de audio HLS sin recargar el video, subs en VTT
- [x] Cada cliente guarda la suya. `set_tracks` queda documentado en `PROTOCOL.md` y no se aplica
- [x] Tests de idioma, índices cruzados entre episodios, y dos clientes con prefs distintas

#### 4.1 — Inventario de pistas (server)

- Exponer al client la lista de tracks del archivo activo (proxy/metadata gocoder o probe propio):
  - Audio: `index`, `language` (ISO), `title`, `isDefault`, codec
  - Subs: `index` | externo, `language`, `title`, `isDefault`, `isForced`, `isHearingImpaired`, codec (`subrip`/`ass`/`hdmv_pgs`/…)
- Normalizar idioma a códigos cortos (`en`, `es`, `ja`, …) aunque el contenedor traiga `eng`/`spa`/IETF.
- Sidecars externos (`.srt`/`.ass`/`.vtt` al lado del MKV) = bonus; el diseño no depende de ellos.
- PGS/imagen: listar; reproducción web solo si hay conversión a texto/VTT (si no, marcar “no soportado en browser” y dejar para Fase 5/mpv en host).

#### 4.2 — Resolver idioma de una pista (barato → caro)

Orden fijo al matchear preferencia ↔ pista:

1. **Tag del contenedor** (`ffprobe` / gocoder `Language`) si no es und/vacío.
2. **Keywords en `title` / nombre de archivo** (misma idea que `subtitles.go` de Kyoo):  
   `en`/`eng`/`english`, `es`/`spa`/`español`/`spanish`/`castellano`/`latino`, `forced`, `hi`/`sdh`/`cc`, etc.
3. **Detección liviana solo si falta tag y keyword** (opcional, cacheada por hash de archivo + índice de pista):
   - Subs de texto: detector de idioma sobre las primeras líneas (librería local chica; no Whisper).
   - Audio sin etiqueta: opcional `detect_language` estilo Super Herramienta (`faster-whisper`) pero con modelo **tiny/base**, pocos segundos + VAD, resultado cacheado. **No** usar `large-v3` ni el pipeline completo de generación de subs en el hot path del player.
4. Si nada matchea → default del contenedor / pista 0.

#### 4.3 — Preferencias persistentes

- Store en disco del host (p.ej. junto a `library.json`): no hace falta cuenta.
- Claves:
  - **Serie** → `seriesId` (preferido: un cambio en S01E02 vale para el resto de la serie).
  - **Película** → `itemId`.
  - **Global** (fallback): idioma de audio / subs por defecto si no hay preferencia por título.
- Shape por clave: `{ audioLang, subLang | "off", preferForced?, updatedAt }`.
- Guardar **códigos de idioma**, nunca el índice de pista (cambia entre episodios/releases).
- Al cambiar pista/subs en el UI del player: persistir de inmediato bajo la clave del título en curso.
- Al abrir un episodio/peli: aplicar preferencia (serie → item → global → default contenedor).

#### 4.4 — Selección en playback (web / HLS)

- Tras `MANIFEST_PARSED` (hls.js): elegir `hls.audioTracks` según `audioLang` resuelto; `hls.setAudioOption` / índice equivalente.
- Subs: cablear proxy de subtítulos gocoder (`/subtitle/...` → VTT) o extracción on-demand a VTT; cargar como text track / subtítulos HLS. Toggle off respeta `"off"`.
- Si el usuario cambia pista a mitad de capítulo: actualizar player + store; **no** reiniciar el encode de video si gocoder ya sirve audio por separado.
- Party: v1 = preferencia **local por cliente** (cada uno puede oír/leer distinto). Sync de pista host→viewers queda fuera de esta fase (solo documentar el gancho en `PROTOCOL.md` si hace falta después).

#### 4.5 — UI mínima

- Menú Audio / Subtítulos en el player (host y viewers).
- Labels humanos: idioma + título de pista si existe (`English (Commentary)`, `Español (Forced)`).
- Indicador de qué se aplicó por preferencia guardada vs default del archivo.

#### 4.6 — Verify

- MKV con 2+ audios (p.ej. `eng` + `spa`): guardar “audio inglés” en un episodio → el siguiente episodio de la misma serie arranca en inglés sin tocar el menú.
- Idem subs (`spa` / `off` / forced).
- Pista solo con title `English` y language und: keywords la resuelven.
- 2 viewers en la misma sala pueden tener prefs distintas sin romper sync de timeline.

### Fase 5 — Player host nivel Jellyfin Desktop

- [x] mpv embebido en Electron para el host (codecs difíciles, PGS, passthrough). Decisión: proceso `mpv.exe` + JSON IPC y `--wid` en un HWND hijo (`koffi`), no un addon de libmpv. Si no hay mpv, el host sigue en HLS
- [x] Subs que el browser no cubre (PGS): el host los muestra con mpv; viewers siguen en VTT/HLS cuando hay texto. Toggle “Player nativo” y passthrough, ambos solo en la ventana del host
- [x] Biblioteca: pósters locales (`poster.jpg` / `folder.jpg` / `<archivo>.jpg`) y temporadas

### Fase 6 — Hardening

- [x] HW accel transcoder (como Kyoo): `MUVIS_HWACCEL=auto|nvidia|vaapi|qsv|disabled`. En Windows, Docker Desktop con `driver: nvidia` (Kyoo en Linux usa CDI). Si el contenedor no responde, cae a CPU y no reintenta por 12 h
- [x] Cache en bind mount (`data/gocoder-cache` o `MUVIS_CACHE_ROOT`), barrido de segmentos con más de 6 h. Master HLS recorta por `MUVIS_MAX_HEIGHT` (1080) y `MUVIS_MAX_BITRATE` (8 Mbps, topes de `videoquality.go`)
- [x] Tests de sync + smoke HLS + smoke selección de pistas MKV
- [x] Empaquetado electron-builder (`npm run pack`)

### Fase 7 — Release = una sola app (sin deps paralelas)

Contrato de producto: el usuario instala `Muvis Party Setup.exe`, tiene acceso directo, abre la app y funciona (MKV/HLS + Share) **sin** Docker Desktop ni cloudflared en el PATH.

- [x] Runtime nativo: gocoder.exe + ffmpeg + Postgres embebidos (`scripts/bundle-transcoder.ps1` → `apps/host/build/`)
- [x] `MUVIS_TRANSCODER=docker` solo para desarrollo; release/pack usa nativo
- [x] `cloudflared.exe` empaquetado; Share no pide instalación aparte
- [x] Docker Compose queda como herramienta de dev (`docker-compose.transcoder*.yml`)
- [x] Warm-up UX mientras arranca el transcoder en frío

---

## 7. Decisiones cerradas (no reabrir sin motivo)

1. **Host = Electron**, viewers = web pura.
2. **Streaming = Kyoo transcoder**, no el HLS casero de raveown como destino final (ese solo sirve de puente en Fase 1 si hace falta).
3. **Party sync = protocolo RaveOwn**, no SyncPlay de Jellyfin (más simple, ya lo conocemos).
4. **Biblioteca in-place** sobre la mediateca del host, sin copiar a AppData.
5. **Sin cuentas** al inicio: PIN + link + `streamToken` de sala para media.
6. Código nuevo vive **solo** en `muvis-party`. `raveown` queda como cantera/referencia.
7. **Local-first**: party server + transcoder en la PC del host. Internet solo vía Share (cloudflared). VPS no es dependencia.
7. **Preferencias de audio/subs** = por serie (`seriesId`) / película (`itemId`) + fallback global; se guardan códigos de idioma (no índices). Resolución: tag contenedor → keywords en título → detección liviana cacheada. Biblioteca tipica = **MKV multi-pista embebido**; sidecars son secundarios. Party v1 no sincroniza la pista entre clientes.

---

## 8. Criterios de “listo para party real”

- [ ] Host abre en &lt; 30–60s en frío con transcoder embebido listo
- [ ] PC limpia **sin** Docker ni cloudflared: party LAN + Share + MKV OK
- [ ] Agregar carpeta de mediateca indexa pelis + series reconocibles
- [ ] Viewer en otra red ve video fluido (720p ladder ok)
- [ ] Play/pausa/seek del host se refleja &lt; ~200ms percibidos
- [ ] Buffer de un viewer pausa la sala y reanuda
- [ ] Chat + mic funcionan
- [x] Cerrar Electron corta tunnel + gocoder + postgres embebido
- [x] MKV multi-audio/subs: preferencia por serie/peli se reaplica en el próximo episodio/visión

---

## 9. Próximo paso inmediato

1. Init git + `.gitignore` en `muvis-party`
2. Clonar/submodulear Kyoo transcoder en `vendor/`
3. Scaffold `apps/server` + `apps/web` + `apps/host` (workspaces)
4. Port `packages/library` desde Piwi (in-place) y `packages/sync` desde RaveOwn
5. Fase 1 jugable en LAN antes de pelear con Go/HLS

Cuando este plan se apruebe en chat, se ejecuta Fase 0→1 sin volver a mezclar features viejas de streaming DRM.
