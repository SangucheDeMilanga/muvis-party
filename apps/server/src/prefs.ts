import fs from "node:fs";
import path from "node:path";
import type { TrackPref } from "./select.ts";

type Stored = TrackPref & { updatedAt: number };

type PrefDb = {
  clients: Record<string, { global?: Stored; titles?: Record<string, Stored> }>;
};

let prefsPath = "";

function empty(): PrefDb {
  return { clients: {} };
}

function load(): PrefDb {
  if (!prefsPath || !fs.existsSync(prefsPath)) return empty();
  try {
    const raw = JSON.parse(fs.readFileSync(prefsPath, "utf8")) as Partial<PrefDb>;
    return { clients: raw.clients && typeof raw.clients === "object" ? raw.clients : {} };
  } catch {
    return empty();
  }
}

function save(db: PrefDb): void {
  if (!prefsPath) return;
  fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
  const tmp = `${prefsPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, prefsPath);
}

export function initPrefs(dataDir: string): void {
  fs.mkdirSync(dataDir, { recursive: true });
  prefsPath = path.join(dataDir, "prefs.json");
  if (!fs.existsSync(prefsPath)) save(empty());
}

export function validClientId(raw: string): string | null {
  const id = raw.trim();
  if (!/^[A-Za-z0-9-]{8,80}$/.test(id)) return null;
  return id;
}

function bucket(db: PrefDb, clientId: string): { global?: Stored; titles: Record<string, Stored> } {
  const current = db.clients[clientId] || {};
  if (!current.titles) current.titles = {};
  db.clients[clientId] = current;
  return current as { global?: Stored; titles: Record<string, Stored> };
}

export function getTitlePref(clientId: string, prefKey: string): Stored | null {
  const found = load().clients[clientId]?.titles?.[prefKey];
  return found || null;
}

export function getGlobalPref(clientId: string): Stored | null {
  return load().clients[clientId]?.global || null;
}

export function setTitlePref(clientId: string, prefKey: string, pref: Stored): void {
  const db = load();
  const row = bucket(db, clientId);
  row.titles[prefKey] = pref;
  save(db);
}

export function setGlobalPref(clientId: string, pref: Stored): void {
  const db = load();
  const row = bucket(db, clientId);
  row.global = pref;
  save(db);
}
