import { useEffect, useState } from "react";
import { Poster, posterUrl } from "./Poster";
import type { CatalogItem } from "./libraryTypes";
import type { LibraryApi } from "./useLibrary";

type Props = {
  library: LibraryApi;
  onOpenDetail: (id: string) => void;
  onPlay: (item: CatalogItem, episodeId?: string) => void;
  onMenu: () => void;
  onSearch: () => void;
};

export function Home({ library, onOpenDetail, onPlay, onMenu, onSearch }: Props) {
  const hero = library.heroItems;
  const [heroIndex, setHeroIndex] = useState(0);
  const slide = hero[heroIndex % Math.max(hero.length, 1)] ?? null;

  useEffect(() => {
    setHeroIndex(0);
  }, [hero.map((item) => item.id).join("|")]);

  useEffect(() => {
    if (hero.length < 2) return;
    const timer = window.setInterval(() => {
      setHeroIndex((i) => (i + 1) % hero.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [hero]);

  const heroBg = slide?.backdropUrl
    ? `url("${slide.backdropUrl}")`
    : slide?.hasPoster
      ? `url("${posterUrl(slide.id)}")`
      : "linear-gradient(135deg,#1a1040,#3a1a10)";

  return (
    <section className="screen is-active" data-screen="home">
      <header className="topnav">
        <div className="topnav__left">
          <button type="button" className="icon-btn" aria-label="Menú" onClick={onMenu}>
            <svg viewBox="0 0 24 24">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <span className="brand">
            Muvis <span>Party</span>
          </span>
        </div>
        <div className="topnav__center">
          <div className="dots" aria-label="Destacados">
            {hero.map((item, i) => (
              <i
                key={item.id}
                className={i === heroIndex ? "is-on" : ""}
                role="button"
                tabIndex={0}
                onClick={() => setHeroIndex(i)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") setHeroIndex(i);
                }}
              />
            ))}
          </div>
        </div>
        <div className="topnav__right">
          <button type="button" className="icon-btn" aria-label="Buscar" onClick={onSearch}>
            <svg viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </button>
          <span className="avatar" title="Perfil host" aria-hidden="true" />
        </div>
      </header>

      <div className="home-scroll">
        {slide ? (
          <section
            className={`hero${slide.backdropUrl || slide.hasPoster ? " has-image" : ""}`}
            style={{ ["--hero-bg" as string]: heroBg }}
          >
            <div className="hero__copy">
              <p className="hero__eyebrow">Destacado</p>
              <h1 className="hero__title">{slide.title}</h1>
              <p className="hero__lede">
                {slide.overview || (slide.hasPoster ? "" : "Sin ficha TMDB. Archivo local.")}
              </p>
              <div className="hero__actions">
                <button
                  type="button"
                  className="btn btn-play"
                  onClick={() => {
                    if (slide.kind === "series") {
                      const first = slide.episodes[0];
                      if (first) onPlay(slide, first.id);
                    } else {
                      onPlay(slide);
                    }
                  }}
                >
                  ▶ Reproducir
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => onOpenDetail(slide.id)}>
                  Más info
                </button>
              </div>
            </div>
          </section>
        ) : (
          <p className="home-empty">
            {library.hostOk === false
              ? "Abrí Muvis Party en la PC del host para ver la biblioteca."
              : "Agregá una carpeta de películas o series para empezar."}
          </p>
        )}

        {library.picks.length ? (
          <Rail title="Elegidos de hoy" items={library.picks} onOpen={onOpenDetail} />
        ) : null}
        {library.continueItems.length ? (
          <section className="rail">
            <div className="rail__head">
              <h2 className="rail__title">Seguir viendo</h2>
            </div>
            <div className="rail__track">
              {library.continueItems.map(({ item }) => (
                <Poster key={`cont-${item.id}`} item={item} onClick={() => onOpenDetail(item.id)} />
              ))}
            </div>
          </section>
        ) : null}
        {library.series.length ? <Rail title="Series" items={library.series} onOpen={onOpenDetail} /> : null}
        {library.movies.length ? <Rail title="Películas" items={library.movies} onOpen={onOpenDetail} /> : null}
        {library.error ? <p className="home-empty error">{library.error}</p> : null}
        {library.library && library.library.tmdbConfigured === false ? (
          <p className="home-empty">
            TMDB sin API key: menú → pegá la key (o `.env` con MUVIS_TMDB_API_KEY) para póster y sinopsis al indexar.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Rail({
  title,
  items,
  onOpen,
}: {
  title: string;
  items: CatalogItem[];
  onOpen: (id: string) => void;
}) {
  return (
    <section className="rail">
      <div className="rail__head">
        <h2 className="rail__title">{title}</h2>
      </div>
      <div className="rail__track">
        {items.map((item) => (
          <Poster key={item.id} item={item} onClick={() => onOpen(item.id)} />
        ))}
      </div>
    </section>
  );
}
