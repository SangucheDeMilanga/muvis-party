# Notas — jellyfin/jellyfin-desktop

Repo: https://github.com/jellyfin/jellyfin-desktop

## Qué es

Cliente de escritorio: Qt WebEngine embebe la UI web de Jellyfin y delega A/V a **libmpv** (MpvQt). No es un media server.

## Ideas a reutilizar (Fase 5)

- Bridge JS ↔ player nativo (`mpvVideoPlayer.js` / nativeshell patterns).
- HW decode (`hwdec`) y passthrough de audio como meta de calidad en el **host**.
- Perfiles / `mpv.conf` para tunear.

## Qué no hacer

- No portar Qt/QML a este monorepo.
- No depender de Jellyfin Server solo para “tener mpv”.
- En Muvis Party el server de bytes es Kyoo transcoder (+ direct play); mpv es opcional para la ventana del host.

## Decisión Fase 5

Jellyfin Desktop dibuja con libmpv dentro de Qt (MpvQt). IPTVnator hace lo mismo con un addon nativo y, en Windows, un HWND hijo + `wid`. Un addon de libmpv puede tirar abajo el proceso de Electron y hay que compilarlo.

Muvis abre `mpv.exe` aparte (JSON IPC por named pipe) y lo embebe con `--wid` en un HWND `STATIC` hijo de la ventana, creado con `koffi` (`WS_CLIPCHILDREN` en el padre). `--hwdec=auto-safe` va siempre. El passthrough (`--audio-spdif`) es un toggle. Si mpv no está instalado, o el HWND falla, el host vuelve al `<video>` / HLS y los viewers no se enteran.

Los viewers no usan mpv. Un PGS se ve en el host; el texto sigue saliendo como VTT para el browser.
