import { resolvePlayable } from "@muvis/library";
import type { Request, Response } from "express";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { cacheMaxAgeMs, sweepTranscodeCache } from "./cache.ts";
import { chooseHwAccel, saveHwMemory, setActiveHw, type HwName } from "./hwaccel.ts";
import { filterMasterPlaylist, ladderLimits, qualityAllowed } from "./ladder.ts";
import { nativePostgresUrl, startNativePostgres, stopNativePostgres } from "./nativePostgres.ts";
import {
  nativeGocoderBin,
  nativeTranscoderDir,
  repoRoot,
  resolveTranscoderBackend,
  type TranscoderBackend,
} from "./runtimePaths.ts";

export { repoRoot };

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

function usesDockerPaths(backend: TranscoderBackend = resolveTranscoderBackend()): boolean {
  return backend === "docker";
}

/** Path gocoder accepts: /video/... in Docker, absolute file path when native. */
export function toGocoderPath(filePath: string, root = libraryRoot()): string | null {
  const base = path.resolve(root);
  const file = path.resolve(filePath);
  const rel = path.relative(base, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  if (usesDockerPaths()) return `/video/${rel.split(/[\\/]/).join("/")}`;
  return file;
}

export type TranscoderPhase = "idle" | "starting" | "ready" | "unavailable";

let phase: TranscoderPhase = "idle";

export function transcoderPhase(): TranscoderPhase {
  return phase;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function composeFiles(mode: HwName): string[] {
  const args = ["-f", "docker-compose.transcoder.yml"];
  if (mode !== "disabled") args.push("-f", `docker-compose.transcoder.${mode}.yml`);
  return args;
}

function composeEnv(mode: HwName): NodeJS.ProcessEnv {
  return {
    ...process.env,
    MUVIS_LIBRARY_ROOT: libraryRoot().replace(/\\/g, "/"),
    MUVIS_CACHE_ROOT: cacheRoot().replace(/\\/g, "/"),
    MUVIS_HWACCEL: mode === "disabled" ? "disabled" : mode,
  };
}

function runDocker(args: string[], env?: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn("docker", args, {
      cwd: repoRoot(),
      env: env || process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    proc.stdout?.on("data", (chunk) => process.stdout.write(chunk));
    proc.stderr?.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", () => resolve(1));
    proc.on("close", (code) => resolve(code ?? 1));
  });
}

/** Candidate paths for Docker Desktop on Windows (for tests + startup). */
export function dockerDesktopCandidates(
  platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (platform !== "win32") return [];
  const pf = env.ProgramFiles || "C:\\Program Files";
  const pf86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = env.LOCALAPPDATA || "";
  const list = [
    path.join(pf, "Docker", "Docker", "Docker Desktop.exe"),
    path.join(pf86, "Docker", "Docker", "Docker Desktop.exe"),
  ];
  if (local) {
    // Classic per-user install + current Docker Desktop user-local layout
    list.push(path.join(local, "Docker", "Docker", "Docker Desktop.exe"));
    list.push(path.join(local, "Programs", "DockerDesktop", "Docker Desktop.exe"));
  }
  return list;
}

function findDockerDesktop(): string | null {
  for (const candidate of dockerDesktopCandidates()) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return null;
}

function dockerDaemonReady(timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("docker", ["info"], {
      windowsHide: true,
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      proc.kill();
      resolve(false);
    }, timeoutMs);
    proc.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

function launchDockerDesktop(exe: string): void {
  try {
    const child = spawn(exe, [], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
  } catch {
    /* ensureDockerEngine reports failure if the daemon never comes up */
  }
}

/** If the engine is down, start Docker Desktop (Windows) and wait. */
export async function ensureDockerEngine(timeoutMs = 180_000): Promise<boolean> {
  if (await dockerDaemonReady()) return true;

  if (process.platform === "win32") {
    const exe = findDockerDesktop();
    if (!exe) {
      console.log(
        "No encontré Docker Desktop. Instalálo una vez para formatos que no son direct-play; la app lo abre sola."
      );
      return false;
    }
    console.log("Docker no estaba listo. Abriendo Docker Desktop…");
    launchDockerDesktop(exe);
  } else {
    console.log("El daemon de Docker no responde. En Linux/macOS iniciá el servicio Docker una vez.");
  }

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(2000);
    if (await dockerDaemonReady()) {
      console.log("Docker listo.");
      return true;
    }
  }
  console.log("Docker no arrancó a tiempo.");
  return false;
}

function dockerComposeUp(mode: HwName): Promise<number> {
  try {
    fs.mkdirSync(cacheRoot(), { recursive: true });
  } catch {
    /* compose will surface a bad mount */
  }
  return runDocker(["compose", ...composeFiles(mode), "up", "-d"], composeEnv(mode));
}

function dockerComposeDown(mode: HwName): Promise<number> {
  return runDocker(["compose", ...composeFiles(mode), "down", "--remove-orphans"], composeEnv(mode));
}

async function waitForTranscoder(timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pingTranscoder("/video/ready", 2000)) {
      lastPingAt = Date.now();
      lastPingOk = true;
      return true;
    }
    await sleep(1500);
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

let cacheSweepStarted = false;
let startPromise: Promise<boolean> | null = null;
let lastStartedMode: HwName | null = null;
let lastBackend: TranscoderBackend | null = null;
let gocoderProc: ChildProcess | null = null;

function dataRoot(): string {
  return process.env.MUVIS_DATA || path.join(repoRoot(), "data");
}

function killProcessTree(proc: ChildProcess | null): void {
  if (!proc?.pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    proc.kill("SIGTERM");
  }
}

async function startNativeGocoder(mode: HwName): Promise<boolean> {
  const gocoder = nativeGocoderBin();
  const dir = nativeTranscoderDir();
  if (!gocoder || !dir) {
    console.log("No encontré gocoder embebido. Corré npm run bundle:runtime.");
    return false;
  }
  if (!(await startNativePostgres(dataRoot()))) return false;

  const cache = cacheRoot();
  const meta = path.join(dataRoot(), "gocoder-meta");
  fs.mkdirSync(cache, { recursive: true });
  fs.mkdirSync(meta, { recursive: true });

  const pathKey = process.platform === "win32" ? "Path" : "PATH";
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    [pathKey]: `${dir}${path.delimiter}${process.env[pathKey] || process.env.PATH || ""}`,
    POSTGRES_URL: nativePostgresUrl(),
    GOCODER_SAFE_PATH: path.resolve(libraryRoot()),
    GOCODER_CACHE_ROOT: cache,
    GOCODER_METADATA_ROOT: meta,
    GOCODER_HWACCEL: mode === "disabled" ? "disabled" : mode,
    GOCODER_PRESET: process.env.MUVIS_GOCODER_PRESET || "veryfast",
  };

  console.log(`Levantando transcoder nativo Kyoo (${mode})…`);
  gocoderProc = spawn(gocoder, [], {
    cwd: dir,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  gocoderProc.stdout?.on("data", (c) => process.stdout.write(c));
  gocoderProc.stderr?.on("data", (c) => process.stderr.write(c));
  gocoderProc.on("exit", (code, signal) => {
    console.log(`gocoder salió code=${code} signal=${signal}`);
    if (gocoderProc) gocoderProc = null;
  });
  gocoderProc.on("error", (err) => {
    console.log("gocoder no arrancó:", err.message);
    gocoderProc = null;
  });

  lastStartedMode = mode;
  lastBackend = "native";
  return waitForTranscoder(120_000);
}

async function startDockerGocoder(): Promise<boolean> {
  if (!(await ensureDockerEngine())) {
    console.log("No pude levantar el transcoder (Docker). Direct-play sigue andando.");
    return false;
  }

  let mode = chooseHwAccel(hwMemoryPath());
  console.log(`Levantando transcoder Kyoo vía Docker (${mode})…`);
  let code = await dockerComposeUp(mode);
  if (code !== 0 && mode !== "disabled") {
    console.log(`HW ${mode} no arrancó. Sigo en CPU.`);
    rememberHw(mode, false);
    mode = "disabled";
    code = await dockerComposeUp(mode);
  }
  if (code !== 0) {
    console.log("No pude levantar el transcoder. Direct-play sigue andando.");
    return false;
  }
  lastStartedMode = mode;
  lastBackend = "docker";
  let ready = await waitForTranscoder(mode === "disabled" ? 180_000 : 60_000);
  if (!ready && mode !== "disabled") {
    console.log(`El transcoder con ${mode} no respondió. Reintento en CPU.`);
    rememberHw(mode, false);
    mode = "disabled";
    const retry = await dockerComposeUp(mode);
    lastStartedMode = mode;
    ready = retry === 0 && (await waitForTranscoder(180_000));
  }
  return ready;
}

async function startTranscoderOnce(): Promise<boolean> {
  if (!cacheSweepStarted) {
    cacheSweepStarted = true;
    sweepCache();
    const timer = setInterval(sweepCache, 30 * 60 * 1000);
    timer.unref?.();
  }

  phase = "starting";

  if (process.env.MUVIS_SKIP_TRANSCODER === "1") {
    setActiveHw("unknown");
    phase = "unavailable";
    return false;
  }

  const backend = resolveTranscoderBackend();
  let ready = false;
  let mode: HwName = "disabled";

  if (backend === "native") {
    mode = chooseHwAccel(hwMemoryPath());
    ready = await startNativeGocoder(mode);
    if (!ready && mode !== "disabled") {
      console.log(`HW ${mode} no respondió en nativo. Reintento en CPU.`);
      rememberHw(mode, false);
      killProcessTree(gocoderProc);
      gocoderProc = null;
      mode = "disabled";
      ready = await startNativeGocoder(mode);
    }
  } else {
    ready = await startDockerGocoder();
    mode = lastStartedMode || "disabled";
  }

  if (ready) {
    setActiveHw(mode);
    rememberHw(mode, true);
    phase = "ready";
    console.log(`Transcoder Kyoo listo (${backend}/${mode})`);
    return true;
  }
  setActiveHw("unknown");
  phase = "unavailable";
  console.log("El transcoder no respondió a tiempo.");
  return false;
}

/** Start gocoder (native bundle or Docker). Never throws: direct-play still works without it. */
export function ensureTranscoder(): Promise<boolean> {
  if (!startPromise) {
    phase = "starting";
    startPromise = startTranscoderOnce().then((ok) => {
      if (!ok) startPromise = null;
      return ok;
    });
  }
  return startPromise;
}

/** If HLS fails and the stack is down, wait for an in-flight start or try again. */
export async function recoverTranscoder(): Promise<boolean> {
  if (await transcoderHealthy()) {
    phase = "ready";
    return true;
  }
  if (startPromise) {
    const ok = await startPromise;
    if (ok || (await transcoderHealthy())) {
      phase = "ready";
      return true;
    }
    startPromise = null;
  }
  return ensureTranscoder();
}

/** Stop native processes or docker compose. Leaves Docker Desktop running. */
export async function stopTranscoder(): Promise<void> {
  const backend = lastBackend || resolveTranscoderBackend();
  if (backend === "native" || gocoderProc) {
    console.log("Bajando transcoder nativo…");
    killProcessTree(gocoderProc);
    gocoderProc = null;
    await stopNativePostgres(dataRoot());
  } else if (await dockerDaemonReady(1500)) {
    const mode = lastStartedMode ?? chooseHwAccel(hwMemoryPath());
    console.log("Bajando transcoder Kyoo (Docker)…");
    await dockerComposeDown(mode);
    if (mode !== "disabled") await dockerComposeDown("disabled");
  }
  lastPingAt = 0;
  lastPingOk = false;
  lastStartedMode = null;
  lastBackend = null;
  startPromise = null;
  phase = "idle";
  setActiveHw("unknown");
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
    void recoverTranscoder();
    if (!res.headersSent) {
      res.status(503).json({
        error: "El transcoder aún no está listo. Si recién abriste la app, esperá un momento e intentá de nuevo.",
      });
    } else res.end();
  });
  req.on("close", () => upstream.destroy());
  upstream.end();
}
