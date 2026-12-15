import { resolvePlayable } from "@muvis/library";
import type { AudioTrackInfo, MediaTracks, SubtitleTrackInfo } from "@muvis/protocol";
import type { Request, Response } from "express";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { encodeGocoderPath, gocoderOrigin, toGocoderPath } from "./gocoder.ts";
import { resolveLanguage, trackLabel } from "./lang.ts";
import { getGlobalPref, getTitlePref, setTitlePref, validClientId } from "./prefs.ts";
import { probeStreams, type ProbeStream } from "./probe.ts";
import { chooseTracks, type TrackPref } from "./select.ts";

const TEXT_EXT: Record<string, string> = {
  subrip: "srt",
  srt: "srt",
  ass: "ass",
  ssa: "ssa",
  webvtt: "vtt",
  vtt: "vtt",
};

const IMAGE_EXT: Record<string, string> = {
  hdmv_pgs_subtitle: "sup",
  pgssub: "sup",
  dvd_subtitle: "sub",
  dvb_subtitle: "sub",
  xsub: "sub",
};

const READABLE = new Set(["srt", "ass", "ssa", "vtt"]);
const SUB_EXT = new Set([".srt", ".vtt", ".ass", ".ssa"]);

type InternalSub = SubtitleTrackInfo & { localFile?: string };

type Inventory = { audio: AudioTrackInfo[]; subs: InternalSub[] };

const inventoryCache = new Map<string, Inventory>();
let ffmpegMissing = false;

let langCachePath = "";

export function initTrackCache(dataDir: string): void {
  fs.mkdirSync(dataDir, { recursive: true });
  langCachePath = path.join(dataDir, "lang-cache.json");
}

function fileKey(filePath: string): string {
  const stat = fs.statSync(filePath);
  return createHash("sha1").update(`${path.resolve(filePath)}|${stat.size}|${stat.mtimeMs}`).digest("hex");
}

function readLangCache(key: string): string | null | undefined {
  if (!langCachePath || !fs.existsSync(langCachePath)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(langCachePath, "utf8")) as { entries?: Record<string, string> };
    const value = raw.entries?.[key];
    if (value === undefined) return undefined;
    return value || null;
  } catch {
    return undefined;
  }
}

function writeLangCache(key: string, language: string | null): void {
  if (!langCachePath) return;
  let entries: Record<string, string> = {};
  if (fs.existsSync(langCachePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(langCachePath, "utf8")) as { entries?: Record<string, string> };
      entries = raw.entries || {};
    } catch {
      entries = {};
    }
  }
  entries[key] = language || "";
  const tmp = `${langCachePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ entries }));
  fs.renameSync(tmp, langCachePath);
}

export type Sidecar = { file: string; name: string };

/** `.srt` / `.ass` / `.vtt` sitting next to the video, same basename. */
export function listSidecars(filePath: string): Sidecar[] {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath, path.extname(filePath));
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Sidecar[] = [];
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!SUB_EXT.has(ext)) continue;
    if (!ent.name.startsWith(base)) continue;
    const rest = ent.name.slice(base.length);
    if (rest !== ext && !rest.startsWith(".")) continue;
    if (ent.name.includes("..")) continue;
    out.push({ file: path.join(dir, ent.name), name: `ext-${ent.name}` });
  }
  return out;
}

function toAudio(stream: ProbeStream, filename: string): AudioTrackInfo {
  const resolved = resolveLanguage({
    tag: stream.language,
    title: stream.title,
    filename,
    flagText: stream.title,
  });
  return {
    index: stream.index,
    language: resolved.language,
    title: stream.title,
    isDefault: stream.isDefault,
    codec: stream.codec,
    label: trackLabel(resolved.language, stream.title, {}, `Audio ${stream.index + 1}`),
  };
}

function toSub(stream: ProbeStream, filename: string): InternalSub {
  const ext = TEXT_EXT[stream.codec] || IMAGE_EXT[stream.codec] || null;
  const resolved = resolveLanguage({
    tag: stream.language,
    title: stream.title,
    filename,
    flagText: stream.title,
  });
  const isForced = stream.isForced || resolved.forced;
  const isHearingImpaired = stream.isHearingImpaired || resolved.hearingImpaired;
  return {
    index: stream.index,
    external: false,
    name: ext ? `${stream.index}.${ext}` : null,
    language: resolved.language,
    title: stream.title,
    isDefault: stream.isDefault || resolved.isDefault,
    isForced,
    isHearingImpaired,
    codec: stream.codec,
    browserSupported: Boolean(ext && READABLE.has(ext)),
    label: trackLabel(
      resolved.language,
      stream.title,
      { forced: isForced, hearingImpaired: isHearingImpaired },
      `Sub ${stream.index + 1}`
    ),
  };
}

function sidecarTrack(side: Sidecar): InternalSub {
  const ext = path.extname(side.file).slice(1).toLowerCase();
  const resolved = resolveLanguage({ filename: path.basename(side.file), flagText: path.basename(side.file) });
  const codec = ext === "srt" ? "subrip" : ext === "vtt" ? "webvtt" : ext;
  return {
    index: null,
    external: true,
    name: side.name,
    language: resolved.language,
    title: null,
    isDefault: resolved.isDefault,
    isForced: resolved.forced,
    isHearingImpaired: resolved.hearingImpaired,
    codec,
    browserSupported: READABLE.has(ext),
    label: trackLabel(
      resolved.language,
      null,
      { forced: resolved.forced, hearingImpaired: resolved.hearingImpaired },
      "Externo"
    ),
    localFile: side.file,
  };
}

type Sample = { ok: true; text: string } | { ok: false };

function sampleEmbedded(filePath: string, index: number): Promise<Sample> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Sample) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const proc = spawn(
      "ffmpeg",
      ["-hide_banner", "-loglevel", "error", "-i", filePath, "-map", `0:s:${index}`, "-f", "srt", "-t", "20", "pipe:1"],
      { windowsHide: true }
    );
    let out = "";
    const timer = setTimeout(() => {
      proc.kill();
      finish(out.trim() ? { ok: true, text: out } : { ok: false });
    }, 8000);
    proc.stdout.on("data", (chunk) => {
      if (out.length < 6000) out += String(chunk);
    });
    proc.on("error", () => {
      ffmpegMissing = true;
      finish({ ok: false });
    });
    proc.on("close", () => finish({ ok: true, text: out }));
  });
}

function sampleSidecar(filePath: string): string | null {
  try {
    const buf = fs.readFileSync(filePath);
    return buf.subarray(0, 8000).toString("utf8");
  } catch {
    return null;
  }
}

async function fillMissingLanguages(filePath: string, subs: InternalSub[]): Promise<void> {
  let probed = 0;
  const key = fileKey(filePath);
  for (const sub of subs) {
    if (sub.language) continue;
    if (!sub.browserSupported) continue;
    const cacheId = sub.external ? `${key}:ext:${sub.name}` : `${key}:${sub.index}`;
    const cached = readLangCache(cacheId);
    if (cached !== undefined) {
      if (cached) {
        sub.language = cached;
        sub.label = trackLabel(cached, sub.title, { forced: sub.isForced, hearingImpaired: sub.isHearingImpaired }, sub.label);
      }
      continue;
    }
    let text: string | null = null;
    let store = false;
    if (sub.external && sub.localFile) {
      text = sampleSidecar(sub.localFile);
      store = text != null;
    } else if (!ffmpegMissing && sub.index != null && probed < 2) {
      probed += 1;
      const sample = await sampleEmbedded(filePath, sub.index);
      if (sample.ok) {
        text = sample.text;
        store = true;
      }
    }
    if (!text) continue;
    const detected = resolveLanguage({ text, flagText: "" }).language;
    if (store) writeLangCache(cacheId, detected);
    if (detected) {
      sub.language = detected;
      sub.label = trackLabel(detected, sub.title, { forced: sub.isForced, hearingImpaired: sub.isHearingImpaired }, sub.label);
    }
  }
}

async function loadInventory(filePath: string): Promise<Inventory> {
  const key = fileKey(filePath);
  const cached = inventoryCache.get(key);
  if (cached) return cached;
  const filename = path.basename(filePath);
  let streams: ProbeStream[] = [];
  try {
    streams = await probeStreams(filePath);
  } catch {
    streams = [];
  }
  const audio = streams.filter((stream) => stream.kind === "audio").map((stream) => toAudio(stream, filename));
  const subs = streams.filter((stream) => stream.kind === "subtitle").map((stream) => toSub(stream, filename));
  for (const side of listSidecars(filePath)) subs.push(sidecarTrack(side));
  const inventory = { audio, subs };
  if (streams.length || subs.length) {
    await fillMissingLanguages(filePath, subs);
    inventoryCache.set(key, inventory);
    if (inventoryCache.size > 40) {
      const first = inventoryCache.keys().next().value;
      if (first) inventoryCache.delete(first);
    }
  }
  return inventory;
}

function publish(subs: InternalSub[]): SubtitleTrackInfo[] {
  return subs.map(({ localFile: _file, ...rest }) => rest);
}

export type HostSubtitle =
  | { mode: "off" }
  | { mode: "embedded"; index: number }
  | { mode: "file"; filePath: string };

export type HostPlayback = {
  filePath: string;
  audioIndex: number | null;
  subtitle: HostSubtitle;
};

function besideMedia(mediaFile: string, sideFile: string): boolean {
  const dir = path.resolve(path.dirname(mediaFile));
  const target = path.resolve(sideFile);
  const rel = path.relative(dir, target);
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel) && !rel.includes(path.sep);
}

/** Map a menu choice to mpv inputs. Sidecar paths stay next to the media file. */
export function playbackFromInventory(
  filePath: string,
  audio: Array<{ index: number }>,
  subs: Array<{ name: string | null; index: number | null; external: boolean; localFile?: string }>,
  audioIndex: number | null,
  subtitleName: string | null
): HostPlayback {
  const audioOk = audio.some((track) => track.index === audioIndex) ? audioIndex : null;
  const off = (): HostPlayback => ({ filePath, audioIndex: audioOk, subtitle: { mode: "off" } });
  if (!subtitleName) return off();
  const sub = subs.find((item) => item.name === subtitleName);
  if (!sub) return off();
  if (sub.external && sub.localFile && besideMedia(filePath, sub.localFile)) {
    return { filePath, audioIndex: audioOk, subtitle: { mode: "file", filePath: sub.localFile } };
  }
  if (!sub.external && sub.index != null) {
    return { filePath, audioIndex: audioOk, subtitle: { mode: "embedded", index: sub.index } };
  }
  return off();
}

export async function readHostPlayback(
  itemId: string,
  episodeId: string | undefined,
  audioIndex: number | null,
  subtitleName: string | null
): Promise<HostPlayback | null> {
  const playable = resolvePlayable(itemId, episodeId);
  if (!playable) return null;
  const inventory = await loadInventory(playable.filePath);
  return playbackFromInventory(playable.filePath, inventory.audio, inventory.subs, audioIndex, subtitleName);
}

function prefsFor(clientId: string | null, prefKey: string): { title: TrackPref | null; global: TrackPref | null } {
  if (!clientId) return { title: null, global: null };
  return { title: getTitlePref(clientId, prefKey), global: getGlobalPref(clientId) };
}

export async function readMediaTracks(
  itemId: string,
  episodeId: string | undefined,
  clientId: string | null
): Promise<MediaTracks | null> {
  const playable = resolvePlayable(itemId, episodeId);
  if (!playable) return null;
  const inventory = await loadInventory(playable.filePath);
  const prefs = prefsFor(clientId, playable.itemId);
  const selected = chooseTracks(inventory.audio, publish(inventory.subs), prefs);
  return {
    itemId: playable.itemId,
    episodeId: playable.episodeId,
    prefKey: playable.itemId,
    scope: playable.episodeId ? "series" : "movie",
    audio: inventory.audio,
    subtitles: publish(inventory.subs),
    selected,
  };
}

function parseLang(value: unknown): string | null | undefined {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const lang = value.trim().toLowerCase();
  if (!/^[a-z]{2,3}$/.test(lang)) return undefined;
  return lang;
}

function parseSubLang(value: unknown): string | "off" | null | undefined {
  if (value === "off") return "off";
  return parseLang(value);
}

export async function handleTracks(req: Request, res: Response): Promise<void> {
  const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId : undefined;
  const clientId = validClientId(typeof req.query.clientId === "string" ? req.query.clientId : "");
  try {
    const body = await readMediaTracks(String(req.params.itemId), episodeId, clientId);
    if (!body) {
      res.status(404).json({ error: "No encontrado" });
      return;
    }
    res.json(body);
  } catch {
    res.status(500).json({ error: "No pude leer las pistas" });
  }
}

export async function handlePrefs(req: Request, res: Response): Promise<void> {
  const clientId = validClientId(String(req.body?.clientId || ""));
  if (!clientId) {
    res.status(400).json({ error: "clientId inválido" });
    return;
  }
  const audioLang = parseLang(req.body?.audioLang);
  const subLang = parseSubLang(req.body?.subLang);
  if (audioLang === undefined || subLang === undefined) {
    res.status(400).json({ error: "Idioma inválido" });
    return;
  }
  const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId : undefined;
  const playable = resolvePlayable(String(req.params.itemId), episodeId);
  if (!playable) {
    res.status(404).json({ error: "No encontrado" });
    return;
  }
  const existing = getTitlePref(clientId, playable.itemId);
  const nextSub = subLang ?? existing?.subLang ?? null;
  setTitlePref(clientId, playable.itemId, {
    audioLang: audioLang ?? existing?.audioLang ?? null,
    subLang: nextSub,
    preferForced: nextSub && nextSub !== "off" ? Boolean(req.body?.preferForced) : false,
    updatedAt: Date.now(),
  });
  try {
    const body = await readMediaTracks(playable.itemId, playable.episodeId, clientId);
    res.json(body);
  } catch {
    res.status(500).json({ error: "No pude leer las pistas" });
  }
}

export function safeSubtitleName(raw: string): string | null {
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!name || name.includes("..") || name.includes("/") || name.includes("\\")) return null;
  if (/^\d{1,4}\.(srt|ass|ssa|vtt)$/.test(name)) return name;
  if (/^ext-[^/\\]{1,180}$/.test(name)) return name;
  return null;
}

export function srtToVtt(raw: string): string {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (/^WEBVTT/i.test(text)) return `${text}\n`;
  const body = text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${body}\n`;
}

function fetchGocoder(pathname: string): Promise<{ status: number; body: Buffer } | null> {
  return new Promise((resolve) => {
    const url = new URL(pathname, gocoderOrigin());
    const req = http.get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      res.on("end", () => resolve({ status: res.statusCode || 502, body: Buffer.concat(chunks) }));
    });
    req.setTimeout(40_000, () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

function sendVtt(res: Response, body: string | Buffer): void {
  res.setHeader("Content-Type", "text/vtt; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(body);
}

export async function handleSubtitle(req: Request, res: Response): Promise<void> {
  const name = safeSubtitleName(String(req.params.name || ""));
  if (!name) {
    res.status(400).json({ error: "Subtítulo inválido" });
    return;
  }
  const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId : undefined;
  const playable = resolvePlayable(String(req.params.itemId), episodeId);
  if (!playable) {
    res.status(404).json({ error: "No encontrado" });
    return;
  }
  let inventory: Inventory;
  try {
    inventory = await loadInventory(playable.filePath);
  } catch {
    res.status(500).json({ error: "No pude leer las pistas" });
    return;
  }
  const sub = inventory.subs.find((item) => item.name === name);
  if (!sub?.browserSupported) {
    res.status(404).json({ error: "Ese subtítulo no se puede mostrar en el browser" });
    return;
  }
  const container = toGocoderPath(playable.filePath);
  if (container) {
    const upstream = await fetchGocoder(
      `/video/${encodeGocoderPath(container)}/subtitle/${encodeURIComponent(name)}?format=vtt`
    );
    if (upstream && upstream.status === 200 && upstream.body.length > 0) {
      sendVtt(res, upstream.body);
      return;
    }
  }
  if (sub.localFile) {
    const ext = path.extname(sub.localFile).toLowerCase();
    if (ext === ".srt" || ext === ".vtt") {
      try {
        sendVtt(res, srtToVtt(fs.readFileSync(sub.localFile, "utf8")));
        return;
      } catch {
        /* fall through */
      }
    }
  }
  res.status(503).json({ error: "No pude convertir el subtítulo" });
}
