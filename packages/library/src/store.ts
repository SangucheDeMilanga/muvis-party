import fs from "node:fs";
import path from "node:path";
import {
  type Episode,
  type LibraryRoot,
  type Movie,
  type Series,
  fileId,
  indexRoot,
  kindFromPath,
  parseDefaultRoots,
} from "./scan.ts";
import { downloadTmdbPoster, tmdbConfigured, tmdbSearch, warnIfTmdbMissing } from "./tmdb.ts";

export type LibraryDb = {
  roots: LibraryRoot[];
  movies: Movie[];
  series: Series[];
  updatedAt: number;
};

export type PublicEpisode = Omit<Episode, "filePath">;
export type PublicMovie = Omit<Movie, "filePath" | "posterPath"> & { hasPoster: boolean };
export type PublicSeries = Omit<Series, "episodes" | "posterPath"> & {
  hasPoster: boolean;
  episodes: PublicEpisode[];
};

export type PublicLibrary = {
  roots: LibraryRoot[];
  movies: PublicMovie[];
  series: PublicSeries[];
  updatedAt: number;
};

export type Playable = {
  itemId: string;
  episodeId?: string;
  title: string;
  filePath: string;
};

let dbPath = "";
let thumbsDir = "";
/** Parent folder(s) that may contain media roots. Empty = any path the host adds locally. */
let allowlistParents: string[] = [];

function pathUnder(parent: string, child: string): boolean {
  const base = path.resolve(parent);
  const target = path.resolve(child);
  const rel = path.relative(base, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Restrict new roots to these parents (library root). Host-approved roots already in the DB stay. */
export function setAllowlistParents(parents: string[]): void {
  allowlistParents = parents.map((item) => path.resolve(item)).filter(Boolean);
}

export function getAllowlistParents(): string[] {
  return [...allowlistParents];
}

export function isPathAllowed(folderOrFile: string, extraRoots: string[] = []): boolean {
  const abs = path.resolve(folderOrFile);
  for (const parent of allowlistParents) {
    if (pathUnder(parent, abs)) return true;
  }
  for (const root of extraRoots) {
    if (pathUnder(root, abs)) return true;
  }
  return allowlistParents.length === 0 && extraRoots.length === 0;
}

function emptyDb(): LibraryDb {
  return { roots: [], movies: [], series: [], updatedAt: Date.now() };
}

function loadDb(): LibraryDb {
  if (!dbPath || !fs.existsSync(dbPath)) return emptyDb();
  try {
    const raw = JSON.parse(fs.readFileSync(dbPath, "utf8")) as Partial<LibraryDb>;
    return {
      roots: Array.isArray(raw.roots) ? raw.roots : [],
      movies: Array.isArray(raw.movies) ? raw.movies : [],
      series: Array.isArray(raw.series) ? raw.series : [],
      updatedAt: raw.updatedAt || Date.now(),
    };
  } catch {
    return emptyDb();
  }
}

function saveDb(db: LibraryDb): void {
  db.updatedAt = Date.now();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const tmp = `${dbPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, dbPath);
}

let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function initLibrary(dataDir: string): void {
  fs.mkdirSync(dataDir, { recursive: true });
  dbPath = path.join(dataDir, "library.json");
  thumbsDir = path.join(dataDir, "thumbs");
  fs.mkdirSync(thumbsDir, { recursive: true });
  if (!fs.existsSync(dbPath)) saveDb(emptyDb());
}

export function getThumbsDir(): string {
  return thumbsDir;
}

export function getLibrary(): PublicLibrary {
  const db = loadDb();
  return {
    roots: db.roots,
    updatedAt: db.updatedAt,
    movies: db.movies.map(({ filePath: _file, posterPath, ...rest }) => ({
      ...rest,
      hasPoster: Boolean(posterPath),
    })),
    series: db.series.map(({ posterPath, episodes, ...show }) => ({
      ...show,
      hasPoster: Boolean(posterPath),
      episodes: episodes.map(({ filePath: _file, ...ep }) => ep),
    })),
  };
}

function rootsContainFile(filePath: string, roots: LibraryRoot[]): boolean {
  return roots.some((root) => pathUnder(root.path, filePath));
}

const POSTER_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

/** Image path for a movie or series id (media root or TMDB thumbs cache). */
export function posterFile(id: string): string | null {
  if (!id || id.includes("..") || id.includes("/") || id.includes("\\")) return null;
  const db = loadDb();
  const movie = db.movies.find((item) => item.id === id);
  const show = db.series.find((item) => item.id === id);
  const file = movie?.posterPath || show?.posterPath;
  if (!file) return null;
  const abs = path.resolve(file);
  if (!POSTER_EXT.has(path.extname(abs).toLowerCase())) return null;
  const underRoot = rootsContainFile(abs, db.roots);
  const underThumbs = Boolean(thumbsDir) && pathUnder(thumbsDir, abs);
  if (!underRoot && !underThumbs) return null;
  if (!fs.existsSync(abs)) return null;
  return abs;
}

type MetaFields = Pick<Movie, "overview" | "tmdbId" | "backdropUrl" | "posterPath">;

function carryMeta(prev: MetaFields | undefined, next: MetaFields): void {
  if (!prev) return;
  if (!next.overview && prev.overview) next.overview = prev.overview;
  if (!next.tmdbId && prev.tmdbId) next.tmdbId = prev.tmdbId;
  if (!next.backdropUrl && prev.backdropUrl) next.backdropUrl = prev.backdropUrl;
  if (!next.posterPath && prev.posterPath && fs.existsSync(prev.posterPath)) {
    next.posterPath = prev.posterPath;
  }
}

async function enrichTitle(
  item: Movie | Series,
  kind: "movie" | "tv"
): Promise<void> {
  const needsOverview = !item.overview;
  const needsPoster = !item.posterPath || !fs.existsSync(item.posterPath);
  if (!needsOverview && !needsPoster) return;
  if (!tmdbConfigured()) return;

  const hit = await tmdbSearch(item.title, kind, item.year);
  if (!hit) return;
  item.tmdbId = hit.tmdbId;
  if (needsOverview && hit.overview) item.overview = hit.overview;
  if (!item.year && hit.year) item.year = hit.year;
  if (hit.backdropPath) {
    item.backdropUrl = `https://image.tmdb.org/t/p/w1280${hit.backdropPath}`;
  }
  if (needsPoster && hit.posterPath && thumbsDir) {
    const dest = path.join(thumbsDir, `${item.id}.jpg`);
    if (await downloadTmdbPoster(hit.posterPath, dest)) item.posterPath = dest;
  }
}

async function enrichLibrary(movies: Movie[], series: Series[]): Promise<void> {
  if (!tmdbConfigured()) {
    warnIfTmdbMissing();
    return;
  }
  for (const movie of movies) await enrichTitle(movie, "movie");
  for (const show of series) await enrichTitle(show, "tv");
}

export function resolvePlayable(itemId: string, episodeId?: string): Playable | null {
  const db = loadDb();
  const movie = db.movies.find((item) => item.id === itemId);
  if (movie) {
    if (!fs.existsSync(movie.filePath)) return null;
    if (!rootsContainFile(movie.filePath, db.roots)) return null;
    if (!isPathAllowed(movie.filePath, db.roots.map((root) => root.path))) return null;
    return { itemId: movie.id, title: movie.title, filePath: movie.filePath };
  }
  const show = db.series.find((item) => item.id === itemId);
  if (!show) return null;
  const ep =
    (episodeId ? show.episodes.find((item) => item.id === episodeId) : null) ||
    show.episodes[0];
  if (!ep || !fs.existsSync(ep.filePath)) return null;
  if (!rootsContainFile(ep.filePath, db.roots)) return null;
  if (!isPathAllowed(ep.filePath, db.roots.map((root) => root.path))) return null;
  const label = ep.episode
    ? `${show.title} · S${String(ep.season).padStart(2, "0")}E${String(ep.episode).padStart(2, "0")}`
    : `${show.title} · ${ep.title}`;
  return { itemId: show.id, episodeId: ep.id, title: label, filePath: ep.filePath };
}

async function rebuild(db: LibraryDb): Promise<void> {
  const prevMovies = new Map(db.movies.map((item) => [item.id, item]));
  const prevSeries = new Map(db.series.map((item) => [item.id, item]));
  const movies: Movie[] = [];
  const series: Series[] = [];
  for (const root of db.roots) {
    if (!fs.existsSync(root.path)) continue;
    const indexed = await indexRoot(root);
    movies.push(...indexed.movies);
    series.push(...indexed.series);
  }
  for (const movie of movies) carryMeta(prevMovies.get(movie.id), movie);
  for (const show of series) carryMeta(prevSeries.get(show.id), show);
  await enrichLibrary(movies, series);
  db.movies = movies;
  db.series = series;
  saveDb(db);
}

/** First launch: index media-default.txt when the library has no roots yet. */
export function seedDefaultRoots(text: string): string[] {
  const db = loadDb();
  if (db.roots.length > 0) return [];
  const added: string[] = [];
  for (const root of parseDefaultRoots(text)) {
    if (!fs.existsSync(root.path) || !fs.statSync(root.path).isDirectory()) continue;
    db.roots.push(root);
    added.push(root.path);
  }
  if (added.length) saveDb(db);
  return added;
}

export function addRoot(folderPath: string, kind?: LibraryRoot["kind"]): Promise<{ ok: true } | { error: string }> {
  return enqueue(async () => {
    const abs = path.resolve(folderPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      return { error: "Carpeta inválida" };
    }
    const db = loadDb();
    const already = db.roots.some((root) => root.path.toLowerCase() === abs.toLowerCase());
    // Default containment: new roots must sit under allowlist parents (library root).
    // Existing roots stay; host can only grow the set under those parents via this API
    // (localhost-only). To add another tree, set MUVIS_LIBRARY_ROOT / allowlist parents.
    if (
      !already &&
      allowlistParents.length > 0 &&
      !allowlistParents.some((parent) => pathUnder(parent, abs))
    ) {
      return {
        error: `Solo se indexan carpetas dentro de: ${allowlistParents.join(" · ")}`,
      };
    }
    if (!already) {
      db.roots.push({ path: abs, kind: kind ?? kindFromPath(abs) });
    }
    await rebuild(db);
    return { ok: true as const };
  });
}

export function removeRoot(folderPath: string): Promise<void> {
  return enqueue(async () => {
    const abs = path.resolve(folderPath);
    const db = loadDb();
    db.roots = db.roots.filter((root) => root.path.toLowerCase() !== abs.toLowerCase());
    await rebuild(db);
  });
}

export function rescan(): Promise<{ movies: number; episodes: number }> {
  return enqueue(async () => {
    const db = loadDb();
    await rebuild(db);
    const fresh = loadDb();
    const episodes = fresh.series.reduce((sum, show) => sum + show.episodes.length, 0);
    return { movies: fresh.movies.length, episodes };
  });
}

export function rootId(folderPath: string): string {
  return fileId(folderPath);
}
