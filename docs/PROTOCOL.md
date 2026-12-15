# Protocolo party

Sin cuentas. PIN (4 dígitos en LAN, 6 con Share ON) + `sessionToken` para reconectar + `streamToken` de sala para media. Un host. `hostOnlyControl` arranca en true: solo el host manda play, pausa y seek.

WebSocket en `/ws`. Mensajes JSON.

## Cliente → server

| type | Quién | Campos |
|---|---|---|
| `create` | cualquiera | `name?` |
| `join` | cualquiera | `pin`, `name?`, `memberId?`, `sessionToken?` |
| `leave` | miembro | — |
| `close_room` | host | — |
| `chat` | miembro | `text` |
| `set_name` | miembro | `name` |
| `set_host_only` | host | `enabled` |
| `kick` | host | `memberId` |
| `transfer_host` | host | `memberId` |
| `reaction` | miembro | `emoji` (❤️ 😂 😮 👏 🔥 😢) |
| `buffering` | miembro | `buffering` |
| `set_local` | host | `itemId`, `episodeId?` |
| `local_state` | quien controla | `playing`, `time` |
| `ping` | miembro | `t0?` |

`local_state.time` está en segundos. El server sube `seq` en play/pausa/seek (>1s) y deja el mismo `seq` en heartbeats. Al pasar a play arma `playAt` = ahora + 120ms para que los viewers arranquen juntos.

Si alguien manda `buffering: true`, la sala queda en pausa. Cuando nadie está buffering, se reanuda si estaba en play. Esos estados salen con `from: "room"`.

## Server → cliente

`created` y `joined` traen `pin`, `memberId`, `name`, `sessionToken` y `snapshot`.

`snapshot`: `pin`, `streamToken`, `members`, `hostId`, `mediaMode` (`none` \| `local`), `local`, `chat`, `hostOnlyControl`, `roomPausedForBuffer`.

`local`: `itemId`, `episodeId?`, `title`, `streamPath`, `directPlay`, `playing`, `time`, `updatedAt`, `seq`, `playAt?`.

`streamPath` es una URL relativa. Si `directPlay` es true, apunta a `/api/media/:itemId/direct` y el video se pide con `Range`. Si no, apunta a `/api/hls/:key/master.m3u8`: el server proxyea ese árbol al transcoder de Kyoo (gocoder). El key no es un path de disco.

Media y HLS exigen el `streamToken` de la sala (`?token=` o header `X-Stream-Token` / `Authorization: Bearer`). Sin token → 401.

El snapshot no incluye paths de disco.

También: `room`, `chat`, `local_state` (`from` = member id o `"room"`), `member_join`, `member_leave`, `reaction`, `kicked`, `room_closed`, `buffering_state`, `pong` (`t0`, `t1`), `error`.

## Share / HTTP admin

cloudflared se conecta a `127.0.0.1` del puerto público, así que ese puerto no puede decidir “esto es el host” mirando la IP. Biblioteca y Share escuchan aparte, solo en loopback, y no entran al tunnel.

- `GET/POST http://127.0.0.1:8788/api/share` — enciende/apaga cloudflared. El tunnel apunta al puerto de la party (UI + WS + HLS), nunca al 8788.
- `GET/POST/DELETE http://127.0.0.1:8788/api/library*` — misma regla.
- `GET /api/rooms/:pin` en el puerto público — rate limit por IP (misma ventana que joins fallidos).
- `GET /api/health` no incluye paths de disco. Si el request trae `CF-Connecting-IP`, tampoco lista las IPs de la LAN.

## Modo media

Solo `none` y `local`.

## Pistas de audio y subtítulos

No van en el WebSocket. Cada browser elige las suyas y el server las guarda en `prefs.json` (junto a `library.json`), con un `clientId` que vive en el `localStorage` de ese browser. Dos viewers de la misma sala pueden oír y leer distinto. El timeline (play, pausa, seek) no se entera.

La clave es el `itemId` de la sala: en una serie es el id de la serie (S01E02 vale para el resto), en una película es el id de esa peli. Se guarda el código corto (`en`, `es`, `off`), nunca el índice de la pista.

| Método | Quién | Qué |
|---|---|---|
| `GET /api/media/:itemId/tracks?episodeId&clientId` | miembro, con `streamToken` | Audio y subs del archivo, más qué pista se eligió (preferencia, global o default del archivo) |
| `PUT /api/media/:itemId/prefs?episodeId` | miembro, con `streamToken` | `{ clientId, audioLang, subLang \| "off", preferForced? }` |
| `GET /api/media/:itemId/subtitle/:name?episodeId&token&format=vtt` | miembro | VTT. PGS y otros subs de imagen se listan y no se sirven |

`audioLang: null` en el PUT deja el audio que ya estaba guardado. Sirve cuando esta pista no tiene idioma.

Resolución del idioma de cada pista: tag del contenedor, después keywords del título (`English`, `latino`, `castellano`, `forced`, `sdh`), después el nombre del archivo si nombra un solo idioma. Si sigue vacío y el sub es texto, se mira un pedazo del texto (cacheado por hash del archivo + índice). No hay Whisper en el camino del play.

Gancho, sin implementar: un mensaje `set_tracks` del host (`audioLang`, `subLang`) podría imponer la pista a los viewers. Hoy no se manda y no se aplica.
