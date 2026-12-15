export type Episode = { id: string; season: number; episode: number; title: string };

export type CatalogMovie = {
  kind: "movie";
  id: string;
  title: string;
  year?: number;
  hasPoster?: boolean;
  overview?: string;
  backdropUrl?: string;
};

export type CatalogSeries = {
  kind: "series";
  id: string;
  title: string;
  year?: number;
  hasPoster?: boolean;
  overview?: string;
  backdropUrl?: string;
  episodes: Episode[];
};

export type CatalogItem = CatalogMovie | CatalogSeries;

export type PublicLibrary = {
  roots: { path: string; kind: string }[];
  movies: Omit<CatalogMovie, "kind">[];
  series: Omit<CatalogSeries, "kind">[];
  updatedAt?: number;
  tmdbConfigured?: boolean;
};

export type ResolvePlayable = {
  itemId: string;
  episodeId?: string;
  title: string;
  streamPath: string;
  directPlay: boolean;
};

export type ContinueEntry = {
  itemId: string;
  episodeId?: string;
  title: string;
  kind: "movie" | "series";
  at: number;
  progressSec?: number;
};

export function asCatalog(library: PublicLibrary | null): CatalogItem[] {
  if (!library) return [];
  const movies: CatalogItem[] = (library.movies ?? []).map((item) => ({ ...item, kind: "movie" as const }));
  const series: CatalogItem[] = (library.series ?? []).map((item) => ({ ...item, kind: "series" as const }));
  return [...series, ...movies];
}

export function episodeBits(ep: Episode, showTitle: string): { code: string; name: string } {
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

export function seasonLabel(number: number): string {
  if (number <= 0) return "Episodios";
  return `Temporada ${number}`;
}
