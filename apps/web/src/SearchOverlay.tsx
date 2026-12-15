import { useEffect, useMemo, useRef, useState } from "react";
import { posterUrl } from "./Poster";
import type { CatalogItem } from "./libraryTypes";

type Props = {
  open: boolean;
  catalog: CatalogItem[];
  onClose: () => void;
  onPick: (id: string) => void;
};

export function SearchOverlay({ open, catalog, onClose, onPick }: Props) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    queueMicrotask(() => inputRef.current?.focus());
  }, [open]);

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((item) => !q || item.title.toLowerCase().includes(q));
  }, [catalog, query]);

  if (!open) return null;

  return (
    <div className="search-overlay is-open" role="dialog" aria-modal="true" aria-label="Buscar">
      <div className="search-bar">
        <input
          ref={inputRef}
          type="search"
          placeholder="Buscar título…"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
        />
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cerrar
        </button>
      </div>
      <div className="search-results">
        {hits.map((item) => (
          <button
            key={item.id}
            type="button"
            className="search-hit"
            onClick={() => {
              onPick(item.id);
              onClose();
            }}
          >
            {item.hasPoster ? (
              <span className="search-hit__thumb">
                <img src={posterUrl(item.id)} alt="" />
              </span>
            ) : (
              <span
                className="search-hit__thumb"
                style={{ ["--art" as string]: "linear-gradient(155deg,#2a2150,#111)" }}
              />
            )}
            <span className="search-hit__meta">
              <strong>{item.title}</strong>
              <small>
                {item.kind === "series" ? "Serie" : "Película"}
                {item.year ? ` · ${item.year}` : ""}
              </small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
