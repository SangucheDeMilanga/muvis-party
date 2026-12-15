# Prompt de handoff — mockup → front real (Muvis Party)

Copiá todo lo que está bajo “PROMPT” y pegalo a otro agente con acceso al repo.

---

## PROMPT

### Objetivo

Convertí el mockup web de `mockup/` en el frontend real de Muvis Party (`apps/web`), sin reescribir el backend de party/library/stream salvo lo mínimo para alimentar la UI (pósters/sinopsis TMDB si hace falta).

El mockup ya cerró el **look** y el **flujo de uso**. Tu trabajo es portarlo a React/TS sobre las APIs y el WS que ya existen, y dejar la app usable de punta a punta para el host.

### Repo y paths

- Repo: este checkout de `muvis-party`
- **Fuente visual / UX (leer primero):**
  - `mockup/index.html`
  - `mockup/styles.css`
  - `mockup/app.js`
- **Destino (app real):**
  - `apps/web/src/App.tsx`
  - `apps/web/src/Library.tsx`
  - `apps/web/src/Player.tsx`
  - `apps/web/src/styles.css`
  - `apps/web/src/useRoom.ts`, `useHostMpv.ts`, `wsUrl.ts`, etc.
- Plan / reglas de agentes: `PLAN.md`, `docs/SOURCES.md`, `docs/PROTOCOL.md`
- Biblioteca real del host (ejemplo): `%AppData%\@muvis\host\data\library.json`
- Medios: carpeta bajo `MUVIS_LIBRARY_ROOT` (ej. `Videos\Movies` + `Videos\Series`)

### Referencias (obligatorio mirar antes de inventar)

Orden del `PLAN.md`:

1. Mockup `mockup/*` (verdad de UI/flujo de esta tarea)
2. Código ya portado en `packages/library` (TMDB, posters, episodios)
3. Party / chat / sync en `apps/server`, `packages/sync`, `packages/protocol`
4. Kyoo / Jellyfin solo si necesitás ideas de player/tracks; no montar stacks enteros

Inspiración visual ya aplicada en el mockup: home tipo HBO Max / Netflix / Jellyfin (negro, filas horizontales, hero). Party layout tipo Teleparty: **video y chat lado a lado**, no overlay.

### Flujo de producto (cerrado — no reinventar)

1. **Al abrir la app (host)** → ir **directo a Home streaming**, no al lobby viejo “Crear sala / PIN” como pantalla principal.
2. Home = hero (carrusel de las **3 piezas más nuevas** de la biblioteca) + rails (Elegidos / Seguir viendo / Series / Películas).
3. Click póster → **Detalle** (backdrop + póster + sinopsis + play / lista de capítulos por temporada).
4. Play → **Player** a pantalla completa (o casi).
5. En el player, esquina **superior derecha**: botón/ícono **“Empezar Party”**.
6. Al tocarlo:
   - crear sala automáticamente (WS `create` / flujo host que ya exista),
   - abrir chat a la **derecha**,
   - **achicar el video** para que video + chat entren en pantalla (grid lado a lado; no superponer chat sobre el video).
7. Viewers que entran por link/PIN pueden seguir usando join; el host no debería “empezar” en un lobby vacío.

### Reglas de contenido / UI (no negociables)

- **Solo** títulos que estén en la biblioteca indexada del host. Nunca inventar Wire / Rehearsal / etc.
- **Sin badges** tipo “NEW EPISODE”, “JUST ADDED”, “NEW”, “LEAVING SOON”, “TOP 10”.
- Pósters, backdrops y sinopsis: misma fuente de metadata (TMDB como Piwi). Si no hay match (ej. `Primetime.mp4`), fallback local limpio — no inventar ficha falsa.
- En el player:
  - **Estáticos:** play/pausa, volumen, idioma de audio, idioma de subtítulos, fullscreen (si aplica).
  - **Ocasionales (solo si corresponde):** “Siguiente capítulo”, “Saltar intro”.
  - **Empezar Party** arriba a la derecha hasta que la party esté activa.

### Qué reutilizar del backend actual

No tires el server. Conectá la UI nueva a:

- Admin library (loopback): `ADMIN_ORIGIN` / `:8788` — `GET /api/library`, roots, rescan, posters locales si existen
- Party WS + `set_local` / playback / chat / reactions (ver `apps/server`, `packages/protocol`, `packages/sync`)
- Media/HLS/tracks/prefs ya cableados en `Player.tsx` / server

Metadata TMDB ya está en `packages/library` (`tmdb.ts` + enrich en `rebuild`): con `MUVIS_TMDB_API_KEY` al agregar root / re-escanear se bajan póster (`data/thumbs/{id}.jpg`) + `overview`/`backdropUrl`. El front solo consume `hasPoster`, `overview`, `backdropUrl` del `/api/library`.

### Alcance de implementación

1. Portar tokens/CSS del mockup a `apps/web/src/styles.css` (o módulos claros), manteniendo tipografías/colores del mockup (negro streaming + acento party naranja).
2. Reemplazar el shell actual (lobby-first + sidebar biblioteca cruda) por pantallas:
   - `Home`
   - `Detail`
   - `Player` (+ modo party split)
   - Search overlay / drawer opcionales como en el mockup
3. `Library.tsx` deja de ser el panel lateral feo: la biblioteca alimenta Home/Detail.
4. Integrar “Empezar Party” con `useRoom` (crear sala + set media actual + mostrar PIN/link + chat).
5. Conservar Share / PIN / host controls donde ya existan, reubicados en la UI nueva (no perder features).
6. Responsive: en desktop party = columnas; en muy angosto se puede apilar, pero el default desktop es Teleparty side-by-side.

### Fuera de alcance (salvo que bloqueen el front)

- Redesign del transcoder Kyoo
- Voz LiveKit
- Reescribir scanner (ya agrupa por carpeta; anti-stray de BB-en-Community ya existe)
- Empaquetado Electron salvo ajustes mínimos de ruta/entry

### Criterios de hecho

- [ ] Abrir web host → Home streaming con **solo** items de `/api/library`
- [ ] Hero = 3 más recientes; dots funcionan
- [ ] Rails sin badges inventados; pósters reales o fallback honesto
- [ ] Detail con sinopsis/póster; episodios scoped a esa serie
- [ ] Player con controles estáticos + ocasionales
- [ ] “Empezar Party” crea sala, split video|chat, PIN visible
- [ ] Chat/sync siguen andando con el protocolo actual
- [ ] No quedan pantallas del mockup “de mentira” desconectadas del backend
- [ ] `mockup/` se puede dejar como referencia; el producto vive en `apps/web`

### Cómo verificar

1. `npm run dev` (server + web) o el launcher del host.
2. Con biblioteca sembrada, recorrer: Home → Community → capítulo → Empezar Party → mandar mensaje de chat.
3. Confirmar que Breaking Bad y Community no mezclan episodios.
4. Comparar visualmente con `npm run mockup` / `http://127.0.0.1:5179` — misma jerarquía, no pixel-perfect obligatorio pero sí el mismo flujo y lenguaje visual.

### Estilo de trabajo

- Cambios quirúrgicos; no refactors ajenos.
- Seguí `PLAN.md` §0 (buscar en fuentes documentadas antes de inventar).
- No commitear secrets (`.env`, API keys TMDB en claro en el repo; usar prefs/env).
- Al terminar: resumen de archivos tocados + cómo probar + gaps si quedó algo mock.

---

FIN DEL PROMPT
