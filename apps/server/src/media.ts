import {
  addRoot,
  getLibrary,
  posterFile,
  removeRoot,
  rescan,
  resolvePlayable,
  tmdbConfigured,
  type LibraryRoot,
} from "@muvis/library";
import type { Express, NextFunction, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { handleHls, hlsStreamPath } from "./gocoder.ts";
import { getHostPrefsPublic, setHostTmdbKey } from "./hostPrefs.ts";
import { isTunneledRequest, requireLoopback } from "./local.ts";
import { probeFile } from "./probe.ts";
import { isValidStreamToken } from "./rooms.ts";
import { handlePrefs, handleSubtitle, handleTracks, readHostPlayback } from "./tracks.ts";

export function directStreamPath(itemId: string, episodeId?: string): string {
  const query = episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : "";
  return `/api/media/${encodeURIComponent(itemId)}/direct${query}`;
}

function readStreamToken(req: Request): string {
  const header = String(req.header("x-stream-token") || "");
  if (header) return header.trim();
  const auth = String(req.header("authorization") || "");
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  if (typeof req.query.token === "string") return req.query.token.trim();
  return "";
}

/** Room token, or host UI on this PC (loopback, not via Share tunnel). */
function requireStreamToken(req: Request, res: Response, next: NextFunction): void {
  const token = readStreamToken(req);
  if (isValidStreamToken(token)) {
    next();
    return;
  }
  if (requireLoopback(req) && !isTunneledRequest(req)) {
    next();
    return;
  }
  res.status(401).json({ error: "Token de sala requerido" });
}

function requireHostLocal(req: Request, res: Response, next: NextFunction): void {
  if (!requireLoopback(req)) {
    res.status(403).json({ error: "Solo el host en esta PC puede administrar la biblioteca" });
    return;
  }
  next();
}

function sendFileRange(req: Request, res: Response, filePath: string): void {
  const size = fs.statSync(filePath).size;
  const ext = filePath.toLowerCase();
  const type = ext.endsWith(".webm")
    ? "video/webm"
    : ext.endsWith(".mov")
      ? "video/quicktime"
      : "video/mp4";
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "no-store");

  const range = req.headers.range;
  if (!range) {
    res.setHeader("Content-Length", size);
    const stream = fs.createReadStream(filePath);
    req.on("close", () => stream.destroy());
    stream.pipe(res);
    return;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) {
    res.status(416).end();
    return;
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= size || end >= size || start > end) {
    res.status(416).setHeader("Content-Range", `bytes */${size}`).end();
    return;
  }
  res.status(206);
  res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  res.setHeader("Content-Length", end - start + 1);
  const stream = fs.createReadStream(filePath, { start, end });
  req.on("close", () => stream.destroy());
  stream.on("error", () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
}

export function registerLibraryRoutes(app: Express): void {
  app.get("/api/library", requireHostLocal, (_req, res) => {
    res.json({ ...getLibrary(), tmdbConfigured: tmdbConfigured() });
  });

  app.get("/api/host-prefs", requireHostLocal, (_req, res) => {
    res.json(getHostPrefsPublic());
  });

  app.post("/api/host-prefs", requireHostLocal, async (req, res) => {
    if (typeof req.body?.tmdbApiKey === "string") {
      const before = tmdbConfigured();
      setHostTmdbKey(req.body.tmdbApiKey);
      // New key: fill missing posters/overviews (items that already have meta are skipped).
      if (!before && tmdbConfigured()) {
        await rescan();
      }
    }
    res.json({ ...getHostPrefsPublic(), library: getLibrary() });
  });

  app.post("/api/library/roots", requireHostLocal, async (req, res) => {
    const folder = String(req.body?.path || "").trim();
    const kind =
      req.body?.kind === "movies" || req.body?.kind === "series"
        ? (req.body.kind as LibraryRoot["kind"])
        : undefined;
    if (!folder) {
      res.status(400).json({ error: "path requerido" });
      return;
    }
    const result = await addRoot(folder, kind);
    if ("error" in result) {
      res.status(400).json(result);
      return;
    }
    res.json({ ...result, library: getLibrary() });
  });

  app.delete("/api/library/roots", requireHostLocal, async (req, res) => {
    const folder = String(req.body?.path || req.query.path || "").trim();
    if (!folder) {
      res.status(400).json({ error: "path requerido" });
      return;
    }
    await removeRoot(folder);
    res.json({ ok: true, library: getLibrary() });
  });

  app.post("/api/library/rescan", requireHostLocal, async (_req, res) => {
    const result = await rescan();
    res.json({ ...result, library: getLibrary() });
  });

  app.get("/api/library/poster/:id", requireHostLocal, (req, res) => {
    const file = posterFile(String(req.params.id || ""));
    if (!file) {
      res.status(404).end();
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const type =
      ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", "private, max-age=86400");
    const stream = fs.createReadStream(file);
    stream.on("error", () => {
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    stream.pipe(res);
  });

  app.get("/api/library/playback/:itemId", requireHostLocal, async (req, res) => {
    const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId : undefined;
    const audioRaw = typeof req.query.audioIndex === "string" ? Number(req.query.audioIndex) : null;
    const audioIndex = audioRaw != null && Number.isInteger(audioRaw) && audioRaw >= 0 && audioRaw <= 64 ? audioRaw : null;
    const subtitleRaw = typeof req.query.subtitle === "string" ? req.query.subtitle.trim() : "";
    const subtitle =
      !subtitleRaw || subtitleRaw === "off" || subtitleRaw.length > 180 || subtitleRaw.includes("..") || /[/\\]/.test(subtitleRaw)
        ? null
        : subtitleRaw;
    try {
      const body = await readHostPlayback(String(req.params.itemId), episodeId, audioIndex, subtitle);
      if (!body) {
        res.status(404).json({ error: "No encontrado" });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.json(body);
    } catch {
      res.status(500).json({ error: "No pude leer el archivo" });
    }
  });

  /** Resolve stream path for host solo play (before Empezar Party creates a room). */
  app.get("/api/library/resolve/:itemId", requireHostLocal, async (req, res) => {
    const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId : undefined;
    const playable = resolvePlayable(String(req.params.itemId || ""), episodeId);
    if (!playable) {
      res.status(404).json({ error: "No está en la biblioteca" });
      return;
    }
    let directPlay = false;
    try {
      directPlay = (await probeFile(playable.filePath)).directPlay;
    } catch {
      directPlay = false;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      itemId: playable.itemId,
      episodeId: playable.episodeId,
      title: playable.title,
      streamPath: directPlay
        ? directStreamPath(playable.itemId, playable.episodeId)
        : hlsStreamPath(playable.itemId, playable.episodeId),
      directPlay,
    });
  });
}

export function registerMediaRoutes(app: Express): void {
  app.get("/api/hls/:key/*", requireStreamToken, handleHls);

  app.get("/api/media/:itemId/tracks", requireStreamToken, (req, res) => {
    void handleTracks(req, res);
  });

  app.put("/api/media/:itemId/prefs", requireStreamToken, (req, res) => {
    void handlePrefs(req, res);
  });

  app.get("/api/media/:itemId/subtitle/:name", requireStreamToken, (req, res) => {
    void handleSubtitle(req, res);
  });

  app.get("/api/media/:itemId/direct", requireStreamToken, (req, res) => {
    const episodeId = typeof req.query.episodeId === "string" ? req.query.episodeId : undefined;
    const playable = resolvePlayable(String(req.params.itemId), episodeId);
    if (!playable) {
      res.status(404).json({ error: "No encontrado" });
      return;
    }
    sendFileRange(req, res, playable.filePath);
  });
}
