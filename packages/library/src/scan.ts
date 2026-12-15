import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const VIDEO_EXTS = new Set([
  ".mp4",
  ".mkv",
  ".avi",
  ".wmv",
  ".mov",
  ".m4v",
  ".flv",
  ".webm",
  ".ts",
  ".m2ts",
  ".mpeg",
  ".mpg",
]);

export type RootKind = "movies" | "series";

export type LibraryRoot = {
  path: string;
  kind: RootKind;
};

export type Movie = {
  kind: "movie";
  id: string;
  title: string;
  year?: number;
  filePath: string;
  /** Local artwork (folder sibling or TMDB cache). Omitted from the public library. */
  posterPath?: string;
  /** Sinopsis TMDB (es), rellenada al indexar si hay API key. */
  overview?: string;
  tmdbId?: number;
  /** Backdrop remoto TMDB (URL completa). */
  backdropUrl?: string;
};

export type Episode = {
  id: string;
  season: number;
  episode: number;
  title: string;
  filePath: string;
};

export type Series = {
  kind: "series";
  id: string;
  title: string;
  year?: number;
  episodes: Episode[];
  posterPath?: string;
  overview?: string;
  tmdbId?: number;
  backdropUrl?: string;
};

const SKIP_DIR = new Set(["node_modules", "$recycle.bin", "system volume information"]);

export function fileId(filePath: string): string {
  return createHash("sha1").update(path.resolve(filePath).toLowerCase()).digest("hex").slice(0, 12);
}

export function cleanTitle(raw: string): string {
  return raw.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
}

export function splitYear(title: string): { title: string; year?: number } {
  const m = title.match(/^(.*?)[\s.-]*\(?((?:19|20)\d{2})\)?\s*$/);
  if (!m) return { title };
  const base = m[1].trim();
  if (!base) return { title };
  return { title: base, year: Number(m[2]) };
}

/**
 * S01E02, 1x02, or leading "01 Title" (season 0 = flat list, no temporada).
 * Bare titles without a number stay null so loose files can be movies.
 */
export function parseEpisode(filename: string): { season: number; episode: number } | null {
  const name = path.basename(filename, path.extname(filename));
  const m1 = name.match(/[Ss](\d{1,2})[Ee](\d{1,3})/);
  if (m1) return { season: Number(m1[1]), episode: Number(m1[2]) };
  const m2 = name.match(/(?:^|[^0-9])(\d{1,2})[xX](\d{1,3})(?:[^0-9]|$)/);
  if (m2) return { season: Number(m2[1]), episode: Number(m2[2]) };
  const m3 = name.match(/^(\d{1,2})(?:\s+|[._-])/);
  if (m3) return { season: 0, episode: Number(m3[1]) };
  return null;
}

/** True when `fileBase` looks like it belongs to sibling show `otherName`. */
export function matchesShowPrefix(fileBase: string, otherName: string): boolean {
  const base = fileBase.trim();
  const name = otherName.trim();
  if (!base || !name) return false;
  if (base.length < name.length) return false;
  if (base.slice(0, name.length).toLowerCase() !== name.toLowerCase()) return false;
  if (base.length === name.length) return true;
  return /[\s._\-–—(]/.test(base[name.length] || "");
}

export function kindFromPath(folderPath: string): RootKind {
  const base = path.basename(folderPath);
  if (/^(pel[ií]culas|movies|films)$/i.test(base)) return "movies";
  return "series";
}

export function parseDefaultRoots(text: string): LibraryRoot[] {
  const roots: LibraryRoot[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const abs = path.resolve(trimmed);
    roots.push({ path: abs, kind: kindFromPath(abs) });
  }
  return roots;
}

export async function scanVideos(dir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (current: string) => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      if (SKIP_DIR.has(ent.name.toLowerCase())) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (ent.isFile() && VIDEO_EXTS.has(path.extname(ent.name).toLowerCase())) files.push(full);
    }
  };
  await walk(dir);
  return files;
}

const ART_NAMES = [
  "poster.jpg",
  "poster.jpeg",
  "poster.png",
  "poster.webp",
  "folder.jpg",
  "folder.jpeg",
  "folder.png",
  "cover.jpg",
  "cover.png",
];

const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp"];

function existingFile(file: string): string | null {
  try {
    if (fs.statSync(file).isFile()) return file;
  } catch {
    return null;
  }
  return null;
}

/** Jellyfin-style artwork in a folder: poster.jpg, folder.jpg, cover.jpg. */
export function findArtwork(dir: string): string | null {
  for (const name of ART_NAMES) {
    const found = existingFile(path.join(dir, name));
    if (found) return found;
  }
  return null;
}

/**
 * Movie art: `<basename>.jpg` beside the file always wins.
 * `poster.jpg` / `folder.jpg` only when this is the only video in its own folder,
 * so a library-root poster is not applied to every loose file.
 */
export function findMovieArtwork(file: string, aloneInOwnFolder: boolean): string | null {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  for (const ext of IMAGE_EXT) {
    const sibling = existingFile(path.join(dir, base + ext));
    if (sibling) return sibling;
  }
  if (!aloneInOwnFolder) return null;
  return findArtwork(dir);
}

function movieFromFile(file: string, titleSource: string): Movie {
  const named = splitYear(cleanTitle(titleSource));
  return {
    kind: "movie",
    id: fileId(file),
    title: named.title || "Sin título",
    year: named.year,
    filePath: file,
  };
}

export async function indexRoot(root: LibraryRoot): Promise<{ movies: Movie[]; series: Series[] }> {
  const files = await scanVideos(root.path);
  if (root.kind === "movies") {
    const byDir = new Map<string, string[]>();
    for (const file of files) {
      const dir = path.dirname(file);
      const list = byDir.get(dir) ?? [];
      list.push(file);
      byDir.set(dir, list);
    }
    const movies: Movie[] = [];
    for (const [dir, list] of byDir) {
      const ownFolder = dir !== path.resolve(root.path);
      const folderTitle = ownFolder && list.length === 1;
      for (const file of list) {
        const source = folderTitle
          ? path.basename(dir)
          : path.basename(file, path.extname(file));
        const movie = movieFromFile(file, source);
        const poster = findMovieArtwork(file, folderTitle);
        if (poster) movie.posterPath = poster;
        movies.push(movie);
      }
    }
    movies.sort((a, b) => a.title.localeCompare(b.title, "es"));
    return { movies, series: [] };
  }

  const byShow = new Map<string, string[]>();
  const loose: string[] = [];
  const rootAbs = path.resolve(root.path);
  for (const file of files) {
    const rel = path.relative(rootAbs, file);
    const parts = rel.split(path.sep);
    if (parts.length < 2) {
      loose.push(file);
      continue;
    }
    const showDir = path.join(rootAbs, parts[0]);
    const list = byShow.get(showDir) ?? [];
    list.push(file);
    byShow.set(showDir, list);
  }

  // Files dropped in the wrong show folder (e.g. "Breaking Bad S03E10" inside Community)
  // move to the sibling folder when the basename matches that show.
  const showDirs = [...byShow.keys()];
  const showNames = showDirs.map((dir) => path.basename(dir));
  const reassigned = new Map<string, string[]>();
  for (const showDir of showDirs) {
    const ownName = path.basename(showDir);
    const kept: string[] = [];
    for (const file of byShow.get(showDir) ?? []) {
      const base = path.basename(file, path.extname(file));
      let moved = false;
      for (let i = 0; i < showNames.length; i++) {
        const siblingName = showNames[i];
        if (siblingName === ownName) continue;
        if (!matchesShowPrefix(base, siblingName)) continue;
        const siblingDir = showDirs[i];
        const list = reassigned.get(siblingDir) ?? [];
        list.push(file);
        reassigned.set(siblingDir, list);
        moved = true;
        break;
      }
      if (!moved) kept.push(file);
    }
    byShow.set(showDir, kept);
  }
  for (const [showDir, extras] of reassigned) {
    byShow.set(showDir, [...(byShow.get(showDir) ?? []), ...extras]);
  }

  const series: Series[] = [];
  for (const [showDir, eps] of byShow) {
    const named = splitYear(cleanTitle(path.basename(showDir)));
    const episodes: Episode[] = eps.map((file) => {
      const parsed = parseEpisode(file) ?? { season: 0, episode: 0 };
      return {
        id: fileId(file),
        season: parsed.season,
        episode: parsed.episode,
        title: cleanTitle(path.basename(file, path.extname(file))),
        filePath: file,
      };
    });
    episodes.sort(
      (a, b) => a.season - b.season || a.episode - b.episode || a.title.localeCompare(b.title, "es")
    );
    const poster = findArtwork(showDir);
    series.push({
      kind: "series",
      id: fileId(showDir),
      title: named.title || path.basename(showDir),
      year: named.year,
      episodes,
      ...(poster ? { posterPath: poster } : {}),
    });
  }
  series.sort((a, b) => a.title.localeCompare(b.title, "es"));
  const movies = loose.map((file) => movieFromFile(file, path.basename(file, path.extname(file))));
  return { movies, series };
}
