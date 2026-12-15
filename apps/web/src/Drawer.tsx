import { ADMIN_ORIGIN } from "@muvis/protocol";
import { useEffect, useState } from "react";
import type { LibraryApi } from "./useLibrary";

type Props = {
  open: boolean;
  library: LibraryApi;
  hostName: string;
  onHostName: (name: string) => void;
  onClose: () => void;
  onHome: () => void;
  onSearch: () => void;
};

export function Drawer({ open, library, hostName, onHostName, onClose, onHome, onSearch }: Props) {
  const [pathInput, setPathInput] = useState("");
  const [tmdbKey, setTmdbKey] = useState("");
  const [tmdbNote, setTmdbNote] = useState<string | null>(null);
  const [tmdbBusy, setTmdbBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    void fetch(`${ADMIN_ORIGIN}/api/host-prefs`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { tmdbConfigured?: boolean; tmdbKeySet?: boolean } | null) => {
        if (!body) return;
        setTmdbNote(
          body.tmdbConfigured
            ? "TMDB activo: póster y sinopsis al indexar títulos nuevos."
            : "Sin API key: los títulos quedan sin póster/sinopsis de TMDB."
        );
      })
      .catch(() => undefined);
  }, [open]);

  if (!open) return null;

  const pickFolder = async () => {
    const picked = await window.muvis?.pickFolder();
    if (picked) await library.addRoot(picked);
  };

  const saveTmdb = async () => {
    setTmdbBusy(true);
    setTmdbNote(null);
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/host-prefs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tmdbApiKey: tmdbKey }),
      });
      const body = (await res.json()) as { tmdbConfigured?: boolean };
      if (!res.ok) throw new Error("No se pudo guardar");
      setTmdbKey("");
      setTmdbNote(
        body.tmdbConfigured
          ? "TMDB guardado. Se rellenaron fichas que faltaban (las que ya tenían meta no se tocan)."
          : "Key borrada."
      );
      await library.load();
    } catch {
      setTmdbNote("No se pudo guardar la key de TMDB.");
    } finally {
      setTmdbBusy(false);
    }
  };

  const roots = (library.library?.roots ?? []).map(
    (root) => root.path.split(/[/\\]/).filter(Boolean).pop() || root.path
  );

  return (
    <div className="drawer is-open">
      <div className="drawer__backdrop" onClick={onClose} />
      <nav className="drawer__panel" aria-label="Navegación">
        <button type="button" onClick={onClose}>
          ✕ Cerrar
        </button>
        <button
          type="button"
          className="is-on"
          onClick={() => {
            onHome();
            onClose();
          }}
        >
          ⌂ Home
        </button>
        <button
          type="button"
          onClick={() => {
            onSearch();
            onClose();
          }}
        >
          ⌕ Buscar
        </button>

        <div className="library-admin">
          <strong style={{ fontSize: "0.8rem", letterSpacing: "0.06em", textTransform: "uppercase" }}>
            Tu nombre (party)
          </strong>
          <input
            value={hostName}
            maxLength={24}
            placeholder="Host"
            onChange={(ev) => onHostName(ev.target.value)}
          />
          <strong style={{ fontSize: "0.8rem", letterSpacing: "0.06em", textTransform: "uppercase" }}>
            TMDB (póster / sinopsis)
          </strong>
          <input
            value={tmdbKey}
            type="password"
            autoComplete="off"
            placeholder="MUVIS_TMDB_API_KEY o pegá acá"
            onChange={(ev) => setTmdbKey(ev.target.value)}
          />
          <button type="button" className="btn btn-ghost" disabled={tmdbBusy || !tmdbKey.trim()} onClick={() => void saveTmdb()}>
            Guardar key
          </button>
          {tmdbNote ? <p className="muted">{tmdbNote}</p> : null}
          <strong style={{ fontSize: "0.8rem", letterSpacing: "0.06em", textTransform: "uppercase" }}>
            Biblioteca
          </strong>
          {window.muvis ? (
            <button type="button" className="btn btn-ghost" disabled={library.busy} onClick={() => void pickFolder()}>
              + Carpeta
            </button>
          ) : (
            <>
              <input
                value={pathInput}
                placeholder="Ruta de carpeta en este PC"
                onChange={(ev) => setPathInput(ev.target.value)}
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={library.busy || !pathInput.trim()}
                onClick={() => void library.addRoot(pathInput.trim()).then(() => setPathInput(""))}
              >
                Agregar
              </button>
            </>
          )}
          <button type="button" className="btn btn-ghost" disabled={library.busy} onClick={() => void library.rescan()}>
            Re-escanear
          </button>
          {roots.length ? <p className="muted">Carpetas: {roots.join(" · ")}</p> : null}
          {library.error ? <p className="error">{library.error}</p> : null}
        </div>
      </nav>
    </div>
  );
}
