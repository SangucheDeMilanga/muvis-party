import fs from "node:fs";
import https from "node:https";
import path from "node:path";

export type TmdbKind = "movie" | "tv";

export type TmdbHit = {
  tmdbId: number;
  title: string;
  overview: string;
  year?: number;
  posterPath?: string;
  backdropPath?: string;
};

/** Optional runtime override (host prefs). Env still wins if set. */
let overrideKey: string | null = null;

export function setTmdbApiKeyOverride(key: string | null): void {
  const clean = (key || "").trim();
  overrideKey = clean || null;
}

function apiKey(): string | null {
  const fromEnv = (process.env.MUVIS_TMDB_API_KEY || process.env.TMDB_API_KEY || "").trim();
  if (fromEnv) return fromEnv;
  return overrideKey;
}

function getJson(url: string): Promise<unknown | null> {
  return new Promise((resolve) => {
    https
      .get(url, (res) => {
        if ((res.statusCode || 0) >= 400) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk as Buffer));
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            resolve(null);
          }
        });
      })
      .on("error", () => resolve(null));
  });
}

function downloadFile(url: string, dest: string): Promise<boolean> {
  return new Promise((resolve) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp`;
    const file = fs.createWriteStream(tmp);
    https
      .get(url, (res) => {
        if ((res.statusCode || 0) >= 400) {
          res.resume();
          file.close();
          try {
            fs.unlinkSync(tmp);
          } catch {
            /* ignore */
          }
          resolve(false);
          return;
        }
        res.pipe(file);
        file.on("finish", () => {
          file.close(() => {
            try {
              fs.renameSync(tmp, dest);
              resolve(true);
            } catch {
              resolve(false);
            }
          });
        });
      })
      .on("error", () => {
        file.close();
        try {
          fs.unlinkSync(tmp);
        } catch {
          /* ignore */
        }
        resolve(false);
      });
  });
}

/** Search TMDB (es-ES). Returns null without API key or on miss. */
export async function tmdbSearch(query: string, kind: TmdbKind, year?: number): Promise<TmdbHit | null> {
  const key = apiKey();
  if (!key) return null;
  const cleaned = query.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  // File names like "El Camino Una Película De Breaking Bad" → try shorter queries too.
  const queries = [cleaned];
  const filmCut = cleaned.replace(/\s+una\s+pel[ií]cula\s+de\s+.+$/i, "").trim();
  if (filmCut && filmCut !== cleaned) queries.push(filmCut);
  const type = kind === "movie" ? "movie" : "tv";
  const yearParam =
    year && kind === "movie"
      ? `&year=${year}`
      : year && kind === "tv"
        ? `&first_air_date_year=${year}`
        : "";

  type RawHit = {
    id: number;
    title?: string;
    name?: string;
    overview?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    release_date?: string;
    first_air_date?: string;
  };

  let hit: RawHit | undefined;
  let q = cleaned;
  for (const candidate of queries) {
    const url =
      `https://api.themoviedb.org/3/search/${type}?api_key=${encodeURIComponent(key)}` +
      `&query=${encodeURIComponent(candidate)}&language=es-ES&include_adult=false${yearParam}`;
    const raw = (await getJson(url)) as { results?: RawHit[] } | null;
    hit = raw?.results?.[0];
    if (hit?.id) {
      q = candidate;
      break;
    }
  }
  if (!hit?.id) return null;
  const date = hit.release_date || hit.first_air_date || "";
  const parsedYear = date.slice(0, 4);
  return {
    tmdbId: hit.id,
    title: (hit.title || hit.name || q).trim(),
    overview: (hit.overview || "").trim(),
    year: /^\d{4}$/.test(parsedYear) ? Number(parsedYear) : year,
    posterPath: hit.poster_path || undefined,
    backdropPath: hit.backdrop_path || undefined,
  };
}

/** Download TMDB poster (`/abc.jpg`) to dest. */
export async function downloadTmdbPoster(posterPath: string, dest: string): Promise<boolean> {
  if (!posterPath.startsWith("/")) return false;
  return downloadFile(`https://image.tmdb.org/t/p/w500${posterPath}`, dest);
}

export function tmdbConfigured(): boolean {
  return Boolean(apiKey());
}

let warnedMissingKey = false;

/** Log once when enrichment is skipped for lack of API key. */
export function warnIfTmdbMissing(): void {
  if (tmdbConfigured() || warnedMissingKey) return;
  warnedMissingKey = true;
  console.warn(
    "[muvis] TMDB sin API key: poné MUVIS_TMDB_API_KEY en .env o en Ajustes del host para póster/sinopsis."
  );
}
