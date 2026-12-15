import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

function ffprobeBin(): string {
  const fromEnv = process.env.MUVIS_FFPROBE;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const bundled = (require("ffprobe-static") as { path: string }).path;
  if (bundled.includes(`${path.sep}app.asar${path.sep}`) || bundled.includes("/app.asar/")) {
    return bundled.replace("app.asar", "app.asar.unpacked");
  }
  return bundled;
}

type FfprobeDump = {
  format?: { duration?: string; format_name?: string };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    tags?: Record<string, string>;
    disposition?: { default?: number; forced?: number; hearing_impaired?: number };
  }>;
};

const dumpCache = new Map<string, Promise<FfprobeDump>>();

function dumpKey(filePath: string): string {
  try {
    const stat = fs.statSync(filePath);
    return `${path.resolve(filePath)}|${stat.size}|${stat.mtimeMs}`;
  } catch {
    return path.resolve(filePath);
  }
}

function runFfprobe(filePath: string): Promise<FfprobeDump> {
  const key = dumpKey(filePath);
  const cached = dumpCache.get(key);
  if (cached) return cached;
  const pending = new Promise<FfprobeDump>((resolve, reject) => {
    const proc = spawn(
      ffprobeBin(),
      ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", filePath],
      { windowsHide: true }
    );
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      proc.kill();
      dumpCache.delete(key);
      reject(new Error("ffprobe timeout"));
    }, 15_000);
    proc.stdout.on("data", (chunk) => {
      out += chunk;
    });
    proc.stderr.on("data", (chunk) => {
      err += chunk;
    });
    proc.on("error", (error) => {
      clearTimeout(timer);
      dumpCache.delete(key);
      reject(error);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        dumpCache.delete(key);
        reject(new Error(err || `ffprobe exit ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(out) as FfprobeDump);
      } catch (error) {
        dumpCache.delete(key);
        reject(error);
      }
    });
  });
  dumpCache.set(key, pending);
  return pending;
}

function tag(tags: Record<string, string> | undefined, key: string): string | null {
  if (!tags) return null;
  const value = tags[key] ?? tags[key.toUpperCase()] ?? tags[key.toLowerCase()];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export type ProbeInfo = {
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
  container: string;
  directPlay: boolean;
};

export function probeFile(filePath: string): Promise<ProbeInfo> {
  return runFfprobe(filePath).then((parsed) => {
    const video = parsed.streams?.find((stream) => stream.codec_type === "video");
    const audio = parsed.streams?.find((stream) => stream.codec_type === "audio");
    const videoCodec = (video?.codec_name || "").toLowerCase();
    const audioCodec = (audio?.codec_name || "").toLowerCase();
    const container = (parsed.format?.format_name || "").toLowerCase();
    const ext = path.extname(filePath).toLowerCase();
    const mp4ish =
      container.includes("mp4") ||
      container.includes("mov") ||
      ext === ".mp4" ||
      ext === ".m4v" ||
      ext === ".mov";
    const directPlay = videoCodec === "h264" && (audioCodec === "aac" || audioCodec === "mp3") && mp4ish;
    return {
      duration: Number(parsed.format?.duration || 0),
      width: video?.width || 0,
      height: video?.height || 0,
      videoCodec,
      audioCodec,
      container,
      directPlay,
    };
  });
}

export type ProbeStream = {
  kind: "audio" | "subtitle";
  /** Index among streams of the same kind. Matches gocoder's audio/subtitle index. */
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  isForced: boolean;
  isHearingImpaired: boolean;
};

export async function probeStreams(filePath: string): Promise<ProbeStream[]> {
  const parsed = await runFfprobe(filePath);
  const out: ProbeStream[] = [];
  const counts = { audio: 0, subtitle: 0 };
  for (const stream of parsed.streams || []) {
    const kind = stream.codec_type === "audio" ? "audio" : stream.codec_type === "subtitle" ? "subtitle" : null;
    if (!kind) continue;
    const index = counts[kind];
    counts[kind] += 1;
    out.push({
      kind,
      index,
      codec: (stream.codec_name || "").toLowerCase(),
      language: tag(stream.tags, "language"),
      title: tag(stream.tags, "title"),
      isDefault: stream.disposition?.default === 1,
      isForced: stream.disposition?.forced === 1,
      isHearingImpaired: stream.disposition?.hearing_impaired === 1,
    });
  }
  return out;
}
