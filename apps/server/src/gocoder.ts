import { resolvePlayable } from "@muvis/library";
import type { Request, Response } from "express";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cacheMaxAgeMs, sweepTranscodeCache } from "./cache.ts";
import { chooseHwAccel, saveHwMemory, setActiveHw, type HwName } from "./hwaccel.ts";
import { filterMasterPlaylist, ladderLimits, qualityAllowed } from "./ladder.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

export function repoRoot(): string {
  return process.env.MUVIS_ROOT || path.resolve(here, "../../..");
}

/** Host folder mounted into gocoder at /video. Override with MUVIS_LIBRARY_ROOT. */
export function libraryRoot(): string {
  return path.resolve(process.env.MUVIS_LIBRARY_ROOT || path.join(os.homedir(), "Videos"));
}

export function gocoderOrigin(): string {
  return (process.env.MUVIS_GOCODER_URL || "http://127.0.0.1:7666").replace(/\/$/, "");
}

/** Host folder mounted into gocoder at /cache. Kyoo wipes kyoo_cache on process start. */
export function cacheRoot(): string {
  if (process.env.MUVIS_CACHE_ROOT) return path.resolve(process.env.MUVIS_CACHE_ROOT);
  const data = process.env.MUVIS_DATA || path.join(repoRoot(), "data");
  return path.join(data, "gocoder-cache");
}

function hwMemoryPath(): string {
  const data = process.env.MUVIS_DATA || path.join(repoRoot(), "data");
  return path.join(data, "hwaccel.json");
}

/** Container path under /video, or null when the file is outside the mount. */
export function toGocoderPath(filePath: string, root = libraryRoot()): string | null {
  const base = path.resolve(root);
  const file = path.resolve(filePath);
  const rel = path.relative(base, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return `/video/${rel.split(/[\\/]/).join("/")}`;
}

/** base64url without padding, same as Go's RawURLEncoding. */
export function encodeGocoderPath(containerPath: string): string {
  return Buffer.from(containerPath, "utf8").toString("base64url");
}

export function hlsKey(itemId: string, episodeId?: string): string {
  return Buffer.from(`${itemId}\n${episodeId || ""}`, "utf8").toString("base64url");
}

export function parseHlsKey(key: string): { itemId: string; episodeId?: string } | null {
  if (!key || /[^A-Za-z0-9_-]/.test(key)) return null;
  let raw: string;
  try {
    raw = Buffer.from(key, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const nl = raw.indexOf("\n");
  if (nl <= 0) return null;
  const itemId = raw.slice(0, nl);
  const episodeId = raw.slice(nl + 1);
  if (!itemId || itemId.includes("\n") || episodeId.includes("\n")) return null;
  return { itemId, episodeId: episodeId || undefined };
}

export function hlsStreamPath(itemId: string, episodeId?: string): string {
  return `/api/hls/${hlsKey(itemId, episodeId)}/master.m3u8`;
}

const HLS_REST =
  /^(?:master\.m3u8|(?:audio\/)?\d+\/[A-Za-z0-9]+\/(?:index\.m3u8|init\.mp4|segment-\d+\.mp4))$/;

function clientIdFrom(req: Request): string {
  const raw = String(req.header("x-client-id") || req.query.clientId || "");
  if (/^[A-Za-z0-9-]{8,80}$/.test(raw)) return raw;
  return "muvis-party";
}

let lastPingAt = 0;
let lastPingOk = false;

export async function transcoderHealthy(): Promise<boolean> {
  if (Date.now() - lastPingAt < 4000) return lastPingOk;
  lastPingAt = Date.now();
  lastPingOk = await pingTranscoder("/video/ready");
  return lastPingOk;
}

function pingTranscoder(pathname: string, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const url = new URL(pathname, gocoderOrigin());
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

function composeArgs(mode: HwName): string[] {
  const args = ["compose", "-f", "docker-compose.transcoder.yml"];
  if (mode !== "disabled") args.push("-f", `docker-compose.transcoder.${mode}.yml`);
  args.push("up", "-d");
  return args;
}

function dockerComposeUp(mode: HwName): Promise<number> {
  const mount = libraryRoot().replace(/\\/g, "/");
  const cache = cacheRoot().replace(/\\/g, "/");
  try {
    fs.mkdirSync(cacheRoot(), { recursive: true });
  } catch {
    /* compose will surface a bad mount */
  }
  return new Promise((resolve) => {
    const proc = spawn("docker", composeArgs(mode), {
      cwd: repoRoot(),
      env: {
        ...process.env,
        MUVIS_LIBRARY_ROOT: mount,
        MUVIS_CACHE_ROOT: cache,
        MUVIS_HWACCEL: mode === "disabled" ? "disabled" : mode,
      },
      windowsHide: true,
    });
    proc.stdout?.on("data", (chunk) => process.stdout.write(chunk));
    proc.stderr?.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", () => resolve(1));
    proc.on("close", (code) => resolve(code ?? 1));
  });
}

async function waitForTranscoder(timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pingTranscoder("/video/ready", 2000)) {
      lastPingAt = Date.now();
      lastPingOk = true;
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return false;
}

function rememberHw(mode: HwName, ok: boolean): void {
  try {
    saveHwMemory(hwMemoryPath(), { mode, ok, at: Date.now() });
  } catch {
    /* preference file is optional */
  }
}

function sweepCache(): void {
  try {
    const removed = sweepTranscodeCache(cacheRoot(), cacheMaxAgeMs());
    if (removed > 0) console.log(`Cache del transcoder: borré ${removed} archivos viejos`);
  } catch {
    /* cache dir may not exist yet */
  }
}

/** Start gocoder if Docker can. Never throws: direct-play still works without it. */
export function ensureTranscoder(): void {
  void (async () => {
    sweepCache();
    const timer = setInterval(sweepCache, 30 * 60 * 1000);
    timer.unref?.();

    let mode = chooseHwAccel(hwMemoryPath());
    console.log(`Levantando transcoder Kyoo (${mode})…`);
    let code = await dockerComposeUp(mode);
    if (code !== 0 && mode !== "disabled") {
      console.log(`HW ${mode} no arrancó. Sigo en CPU.`);
      rememberHw(mode, false);
      mode = "disabled";
      code = await dockerComposeUp(mode);
    }
    if (code !== 0) {
      setActiveHw("unknown");
      console.log("No pude levantar el transcoder. Direct-play sigue andando. Abrí Docker Desktop y reintentá.");
      return;
    }
    let ready = await waitForTranscoder(mode === "disabled" ? 180_000 : 60_000);
    if (!ready && mode !== "disabled") {
      console.log(`El transcoder con ${mode} no respondió. Reintento en CPU.`);
      rememberHw(mode, false);
      mode = "disabled";
      const retry = await dockerComposeUp(mode);
      ready = retry === 0 && (await waitForTranscoder(180_000));
    }
    if (ready) {
      setActiveHw(mode);
      rememberHw(mode, true);
      console.log(`Transcoder Kyoo listo (${mode})`);
    } else {
      setActiveHw("unknown");
      console.log("El transcoder no respondió a tiempo.");
    }
  })();
}

export function handleHls(req: Request, res: Response): void {
  const parsed = parseHlsKey(String(req.params.key || ""));
  const rawRest = req.params[0] ?? req.params["0"];
  const rest = Array.isArray(rawRest) ? rawRest.join("/") : String(rawRest || "");
  if (!parsed || !HLS_REST.test(rest)) {
    res.status(400).json({ error: "Ruta HLS inválida" });
    return;
  }
  const playable = resolvePlayable(parsed.itemId, parsed.episodeId);
  if (!playable) {
    res.status(404).json({ error: "No encontrado" });
    return;
  }
  const containerPath = toGocoderPath(playable.filePath);
  if (!containerPath) {
    res.status(400).json({ error: "El archivo está fuera de la carpeta del transcoder" });
    return;
  }

  const limits = ladderLimits();
  if (!qualityAllowed(rest, limits)) {
    res.status(403).json({ error: "Esa calidad supera el límite de la sala" });
    return;
  }

  const clientId = clientIdFrom(req);
  const target = new URL(`${gocoderOrigin()}/video/${encodeGocoderPath(containerPath)}/${rest}`);
  target.searchParams.set("clientId", clientId);
  const isMaster = rest === "master.m3u8";

  const upstream = http.request(
    target,
    {
      method: "GET",
      headers: {
        "X-CLIENT-ID": clientId,
        ...(req.headers.range ? { Range: String(req.headers.range) } : {}),
      },
    },
    (up) => {
      if (!isMaster) {
        res.status(up.statusCode || 502);
        const type = up.headers["content-type"];
        if (type) res.setHeader("Content-Type", type);
        if (up.headers["content-range"]) res.setHeader("Content-Range", String(up.headers["content-range"]));
        if (up.headers["accept-ranges"]) res.setHeader("Accept-Ranges", String(up.headers["accept-ranges"]));
        if (up.headers["content-length"]) res.setHeader("Content-Length", String(up.headers["content-length"]));
        res.setHeader("Cache-Control", "no-store");
        up.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      up.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      up.on("end", () => {
        const raw = Buffer.concat(chunks);
        const status = up.statusCode || 502;
        if (status !== 200) {
          if (!res.headersSent) res.status(status);
          res.end(raw);
          return;
        }
        const body = Buffer.from(filterMasterPlaylist(raw.toString("utf8"), limits));
        if (!res.headersSent) {
          res.status(200);
          res.setHeader("Content-Type", String(up.headers["content-type"] || "application/vnd.apple.mpegurl"));
          res.setHeader("Content-Length", String(body.length));
          res.setHeader("Cache-Control", "no-store");
        }
        res.end(body);
      });
    }
  );
  upstream.setTimeout(0);
  upstream.on("error", () => {
    if (!res.headersSent) res.status(503).json({ error: "El transcoder no está corriendo" });
    else res.end();
  });
  req.on("close", () => upstream.destroy());
  upstream.end();
}
