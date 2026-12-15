import { setTmdbApiKeyOverride, tmdbConfigured } from "@muvis/library";
import fs from "node:fs";
import path from "node:path";

type HostPrefs = {
  tmdbApiKey?: string;
};

let prefsPath = "";
let prefs: HostPrefs = {};

export function initHostPrefs(dataDir: string): void {
  prefsPath = path.join(dataDir, "host-prefs.json");
  prefs = load();
  applyTmdb();
}

function load(): HostPrefs {
  if (!prefsPath || !fs.existsSync(prefsPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(prefsPath, "utf8")) as HostPrefs;
  } catch {
    return {};
  }
}

function save(): void {
  if (!prefsPath) return;
  fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
  const tmp = `${prefsPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2));
  fs.renameSync(tmp, prefsPath);
}

function applyTmdb(): void {
  setTmdbApiKeyOverride(prefs.tmdbApiKey || null);
}

export function getHostPrefsPublic(): { tmdbConfigured: boolean; tmdbKeySet: boolean } {
  return {
    tmdbConfigured: tmdbConfigured(),
    tmdbKeySet: Boolean((prefs.tmdbApiKey || "").trim() || process.env.MUVIS_TMDB_API_KEY || process.env.TMDB_API_KEY),
  };
}

export function setHostTmdbKey(key: string): { tmdbConfigured: boolean; tmdbKeySet: boolean } {
  const clean = key.trim();
  if (clean) prefs.tmdbApiKey = clean;
  else delete prefs.tmdbApiKey;
  save();
  applyTmdb();
  return getHostPrefsPublic();
}
