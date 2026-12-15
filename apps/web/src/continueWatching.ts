import type { ContinueEntry } from "./libraryTypes";

const KEY = "muvis-continue";
const RECENT_KEY = "muvis-recent-ids";

function readList(): ContinueEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "[]") as ContinueEntry[];
    return Array.isArray(raw) ? raw.filter((item) => item && typeof item.itemId === "string") : [];
  } catch {
    return [];
  }
}

function writeList(list: ContinueEntry[]) {
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 24)));
}

export function getContinueWatching(): ContinueEntry[] {
  return readList().sort((a, b) => b.at - a.at);
}

export function touchContinue(entry: Omit<ContinueEntry, "at"> & { at?: number }) {
  const next: ContinueEntry = { ...entry, at: entry.at ?? Date.now() };
  const list = readList().filter(
    (item) => !(item.itemId === next.itemId && (item.episodeId || "") === (next.episodeId || ""))
  );
  list.unshift(next);
  writeList(list);
  pushRecent(next.itemId);
}

export function getRecentIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]") as string[];
    return Array.isArray(raw) ? raw.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function pushRecent(id: string) {
  const next = [id, ...getRecentIds().filter((item) => item !== id)].slice(0, 12);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
}

export function markOpened(id: string) {
  pushRecent(id);
}
