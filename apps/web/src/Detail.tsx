import { useEffect, useMemo, useState } from "react";
import { posterUrl } from "./Poster";
import { episodeBits, seasonLabel, type CatalogItem, type Episode } from "./libraryTypes";

type Props = {
  item: CatalogItem;
  onBack: () => void;
  onSearch: () => void;
  onPlay: (item: CatalogItem, episodeId?: string) => void;
};

export function Detail({ item, onBack, onSearch, onPlay }: Props) {
  const seasons = useMemo(() => {
    if (item.kind !== "series") return [] as [number, Episode[]][];
    const groups = new Map<number, Episode[]>();
    for (const ep of item.episodes) {
      const list = groups.get(ep.season) ?? [];
      list.push(ep);
      groups.set(ep.season, list);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [item]);

  const [season, setSeason] = useState<number | null>(seasons[0]?.[0] ?? null);
  useEffect(() => {
    setSeason(seasons[0]?.[0] ?? null);
  }, [item.id, seasons]);
  const selected = seasons.find((group) => group[0] === season) ?? seasons[0] ?? null;

  const bg = item.backdropUrl
    ? `url("${item.backdropUrl}")`
    : item.hasPoster
      ? `url("${posterUrl(item.id)}")`
      : "linear-gradient(135deg,#1a1040,#111)";

  const meta =
    item.kind === "series"
      ? `${item.year ? `${item.year} · ` : ""}${item.episodes.length} capítulo${item.episodes.length === 1 ? "" : "s"}`
      : item.year
        ? `${item.year} · Película`
        : "Película local";

  return (
    <section className="screen is-active" data-screen="detail">
      <header className="topnav">
        <div className="topnav__left">
          <button type="button" className="brand" onClick={onBack}>
            Muvis <span>Party</span>
          </button>
        </div>
        <div className="topnav__right">
          <button type="button" className="icon-btn" aria-label="Buscar" onClick={onSearch}>
            <svg viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </button>
        </div>
      </header>

      <div className="detail">
        <div
          className={`detail__hero${item.backdropUrl || item.hasPoster ? " has-image" : ""}`}
          style={{ ["--art" as string]: bg }}
        >
          <button type="button" className="detail__back" onClick={onBack}>
            ← Volver
          </button>
          <div className="detail__layout">
            {item.hasPoster ? (
              <img className="detail__poster" src={posterUrl(item.id)} alt="" />
            ) : null}
            <div className="detail__body">
              <p className="detail__kind">{item.kind === "series" ? "Serie" : "Película"}</p>
              <h1 className="detail__title">{item.title}</h1>
              <p className="detail__meta">{meta}</p>
              <p className="detail__meta">
                {item.overview || "Sin sinopsis TMDB. Se muestra el título del archivo local."}
              </p>
              <div className="detail__actions">
                <button
                  type="button"
                  className="btn btn-play"
                  onClick={() => {
                    if (item.kind === "series") {
                      const first = selected?.[1][0] ?? item.episodes[0];
                      if (first) onPlay(item, first.id);
                    } else {
                      onPlay(item);
                    }
                  }}
                >
                  ▶ Reproducir
                </button>
              </div>
            </div>
          </div>
        </div>

        {item.kind === "series" ? (
          <div className="detail__panel">
            <h2 className="rail__title">Capítulos</h2>
            {seasons.length > 1 ? (
              <div className="season-tabs">
                {seasons.map(([num]) => (
                  <button
                    key={num}
                    type="button"
                    className={(selected?.[0] ?? num) === num ? "is-on" : ""}
                    onClick={() => setSeason(num)}
                  >
                    {seasonLabel(num)}
                  </button>
                ))}
              </div>
            ) : seasons.length === 1 ? (
              <p className="detail__meta" style={{ marginBottom: "0.75rem" }}>
                {seasonLabel(seasons[0][0])}
              </p>
            ) : null}
            <ul className="ep-list">
              {(selected?.[1] ?? []).map((ep) => {
                const bits = episodeBits(ep, item.title);
                return (
                  <li key={ep.id}>
                    <button type="button" className="ep-row" onClick={() => onPlay(item, ep.id)}>
                      <span className="ep-row__code">{bits.code || "·"}</span>
                      <span className="ep-row__title">{bits.name || ep.title}</span>
                      <span className="ep-row__play">▶ Play</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
