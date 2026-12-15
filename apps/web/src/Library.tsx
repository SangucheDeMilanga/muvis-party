import { ADMIN_ORIGIN } from "@muvis/protocol";
import { useEffect, useMemo, useState } from "react";

type Episode = { id: string; season: number; episode: number; title: string };

type LibraryItem = {
  roots: { path: string; kind: string }[];
  movies: {
    id: string;
    title: string;
    year?: number;
    hasPoster?: boolean;
    overview?: string;
    backdropUrl?: string;
  }[];
  series: {
    id: string;
    title: string;
    year?: number;
    hasPoster?: boolean;
    overview?: string;
    backdropUrl?: string;
    episodes: Episode[];
  }[];
};

type Props = {
  onPick: (itemId: string, episodeId?: string) => void;
};

type Tab = "movies" | "series";

function initials(title: string): string {
  const words = title
    .split(/\s+/)
    .filter((word) => /[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(word))
    .slice(0, 2);
  if (!words.length) return "·";
  return words.map((word) => word[0]?.toUpperCase() || "").join("");
}

function episodeBits(ep: Episode, showTitle: string): { code: string; name: string } {
  let code = "";
  if (ep.season > 0 && ep.episode > 0) {
    code = `S${String(ep.season).padStart(2, "0")}E${String(ep.episode).padStart(2, "0")}`;
  } else if (ep.episode > 0) {
    code = `E${String(ep.episode).padStart(2, "0")}`;
  }
  let name = ep.title
    .replace(/\bS\d{1,2}E\d{1,3}\b/gi, "")
    .replace(/\b\d{1,2}x\d{1,3}\b/gi, "")
    .replace(/^\d{1,2}[\s._-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const show = showTitle.trim();
  if (show && name.toLowerCase() === show.toLowerCase()) name = "";
  else if (show && name.toLowerCase().startsWith(`${show.toLowerCase()} `)) {
    name = name.slice(show.length).replace(/^[\s.\-–:]+/, "").trim();
  }
  return { code, name };
}

function seasonLabel(number: number): string {
  if (number <= 0) return "Episodios";
  return `Temporada ${number}`;
}

function PosterFace({ id, title, hasPoster }: { id: string; title: string; hasPoster?: boolean }) {
  const [broken, setBroken] = useState(false);
  if (hasPoster && !broken) {
    return (
      <img
        className="poster__img"
        alt=""
        src={`${ADMIN_ORIGIN}/api/library/poster/${encodeURIComponent(id)}`}
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span className="poster__fallback">
      <span className="poster__fallback-icon" aria-hidden>
        📺
      </span>
      <span className="poster__fallback-title">{title}</span>
      <span className="poster__fallback-initials">{initials(title)}</span>
    </span>
  );
}

export function Library({ onPick }: Props) {
  const [library, setLibrary] = useState<LibraryItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pathInput, setPathInput] = useState("");
  const [openSeries, setOpenSeries] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("series");

  const load = async () => {
    const res = await fetch(`${ADMIN_ORIGIN}/api/library`);
    if (!res.ok) throw new Error("No se pudo leer la biblioteca");
    setLibrary((await res.json()) as LibraryItem);
  };

  useEffect(() => {
    load().catch(() => setError("La biblioteca solo se abre en la PC del host."));
  }, []);

  const addRoot = async (folder: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/library/roots`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: folder }),
      });
      const body = (await res.json()) as { error?: string; library?: LibraryItem };
      if (!res.ok) throw new Error(body.error || "No se pudo agregar");
      if (body.library) setLibrary(body.library);
      setPathInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const rescan = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/library/rescan`, { method: "POST" });
      const body = (await res.json()) as { library?: LibraryItem; error?: string };
      if (!res.ok) throw new Error(body.error || "No se pudo re-escanear");
      if (body.library) setLibrary(body.library);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo re-escanear");
    } finally {
      setBusy(false);
    }
  };

  const pickFolder = async () => {
    const picked = await window.muvis?.pickFolder();
    if (picked) await addRoot(picked);
  };

  const q = query.trim().toLowerCase();
  const movies = (library?.movies ?? []).filter((item) => item.title.toLowerCase().includes(q));
  const series = (library?.series ?? []).filter((item) => item.title.toLowerCase().includes(q));
  const show = series.find((item) => item.id === openSeries) ?? null;
  const seasons = useMemo(() => {
    const groups = new Map<number, Episode[]>();
    for (const ep of show?.episodes ?? []) {
      const list = groups.get(ep.season) ?? [];
      list.push(ep);
      groups.set(ep.season, list);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [show]);
  const selectedSeason = seasons.find((group) => group[0] === season) ?? seasons[0] ?? null;
  const rootNames = (library?.roots ?? []).map((root) => root.path.split(/[/\\]/).filter(Boolean).pop() || root.path);

  return (
    <section className="panel library-panel">
      <header className="panel__head">
        <h2>
          <span aria-hidden>📚</span> Biblioteca
        </h2>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void rescan()}>
          Re-escanear
        </button>
      </header>

      <div className="library-toolbar">
        {window.muvis ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void pickFolder()}>
            + Carpeta
          </button>
        ) : (
          <div className="row library-add">
            <input
              value={pathInput}
              placeholder="Ruta de carpeta en este PC"
              onChange={(ev) => setPathInput(ev.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !pathInput.trim()}
              onClick={() => void addRoot(pathInput.trim())}
            >
              Agregar
            </button>
          </div>
        )}
        <input
          className="library-search"
          value={query}
          placeholder="Buscar título…"
          onChange={(ev) => setQuery(ev.target.value)}
        />
      </div>

      {rootNames.length ? (
        <p className="library-roots muted">
          Carpetas: {rootNames.join(" · ")}
        </p>
      ) : null}

      {error ? <p className="error">{error}</p> : null}

      {show ? (
        <div className="series">
          <button
            type="button"
            className="textish"
            onClick={() => {
              setOpenSeries(null);
              setSeason(null);
            }}
          >
            ← Volver a series
          </button>
          <div className="series__head">
            <div className="series__poster">
              <PosterFace id={show.id} title={show.title} hasPoster={show.hasPoster} />
            </div>
            <div className="series__meta">
              <strong className="series__title">{show.title}</strong>
              <p className="muted">
                {show.episodes.length} capítulo{show.episodes.length === 1 ? "" : "s"}
                {show.year ? ` · ${show.year}` : ""}
              </p>
              {show.overview ? <p className="series__overview muted">{show.overview}</p> : null}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const first = selectedSeason?.[1][0] ?? show.episodes[0];
                  if (first) onPick(show.id, first.id);
                }}
              >
                ▶ Reproducir
              </button>
            </div>
          </div>
          {seasons.length > 1 ? (
            <div className="seasons" role="tablist">
              {seasons.map(([number]) => (
                <button
                  key={number}
                  type="button"
                  role="tab"
                  aria-selected={(selectedSeason?.[0] ?? number) === number}
                  onClick={() => setSeason(number)}
                >
                  {seasonLabel(number)}
                </button>
              ))}
            </div>
          ) : seasons.length === 1 ? (
            <p className="muted">{seasonLabel(seasons[0][0])}</p>
          ) : null}
          <ul className="episodes">
            {(selectedSeason?.[1] ?? []).map((ep) => {
              const bits = episodeBits(ep, show.title);
              return (
                <li key={ep.id}>
                  <button type="button" onClick={() => onPick(show.id, ep.id)}>
                    {bits.code ? <span className="episodes__code">{bits.code}</span> : null}
                    <span className="episodes__name">{bits.name || ep.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <>
          <div className="library-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              className={tab === "movies" ? "active" : ""}
              aria-selected={tab === "movies"}
              onClick={() => setTab("movies")}
            >
              🎬 Películas
              <span className="library-tabs__count">{movies.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              className={tab === "series" ? "active" : ""}
              aria-selected={tab === "series"}
              onClick={() => setTab("series")}
            >
              📺 Series
              <span className="library-tabs__count">{series.length}</span>
            </button>
          </div>

          {tab === "movies" ? (
            movies.length ? (
              <div className="posters">
                {movies.map((movie) => (
                  <button key={movie.id} type="button" className="poster" onClick={() => onPick(movie.id)}>
                    <span className="poster__art">
                      {movie.hasPoster ? (
                        <PosterFace id={movie.id} title={movie.title} hasPoster />
                      ) : (
                        <span className="poster__fallback">
                          <span className="poster__fallback-icon" aria-hidden>
                            🎬
                          </span>
                          <span className="poster__fallback-title">{movie.title}</span>
                        </span>
                      )}
                    </span>
                    <span className="poster__title">
                      {movie.title}
                      {movie.year ? <span className="muted"> {movie.year}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="library-empty muted">
                {q ? "Nada con ese nombre en películas." : "Todavía no hay películas indexadas."}
              </p>
            )
          ) : series.length ? (
            <div className="posters">
              {series.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="poster"
                  onClick={() => {
                    setSeason(null);
                    setOpenSeries(item.id);
                  }}
                >
                  <span className="poster__art">
                    <PosterFace id={item.id} title={item.title} hasPoster={item.hasPoster} />
                  </span>
                  <span className="poster__title">
                    {item.title}
                    <span className="muted"> · {item.episodes.length} cap.</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="library-empty muted">
              {q
                ? "Nada con ese nombre en series."
                : "Agregá la carpeta Series. Cada subcarpeta es una serie."}
            </p>
          )}
        </>
      )}
    </section>
  );
}
