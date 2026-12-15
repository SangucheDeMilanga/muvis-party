import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export function repoRoot(): string {
  return process.env.MUVIS_ROOT || path.resolve(here, "../../..");
}

/** Packaged Electron resources or repo apps/host/build during unpackaged runs. */
export function runtimeBuildRoot(): string {
  const root = repoRoot();
  const packaged = path.join(root, "transcoder");
  if (fs.existsSync(path.join(packaged, "gocoder.exe")) || fs.existsSync(path.join(packaged, "gocoder"))) {
    return root;
  }
  return path.join(root, "apps", "host", "build");
}

export function nativeGocoderBin(): string | null {
  const build = runtimeBuildRoot();
  const win = path.join(build, "transcoder", "gocoder.exe");
  const unix = path.join(build, "transcoder", "gocoder");
  if (process.platform === "win32" && fs.existsSync(win)) return win;
  if (fs.existsSync(unix)) return unix;
  if (fs.existsSync(win)) return win;
  return null;
}

export function nativeTranscoderDir(): string | null {
  const bin = nativeGocoderBin();
  return bin ? path.dirname(bin) : null;
}

export function nativePostgresBinDir(): string | null {
  const build = runtimeBuildRoot();
  const dir = path.join(build, "postgres", "bin");
  const exe = process.platform === "win32" ? "postgres.exe" : "postgres";
  return fs.existsSync(path.join(dir, exe)) ? dir : null;
}

export function bundledCloudflared(): string | null {
  const build = runtimeBuildRoot();
  const win = path.join(build, "cloudflared", "cloudflared.exe");
  const unix = path.join(build, "cloudflared", "cloudflared");
  if (process.platform === "win32" && fs.existsSync(win)) return win;
  if (fs.existsSync(unix)) return unix;
  if (fs.existsSync(win)) return win;
  return null;
}

export type TranscoderBackend = "native" | "docker";

/** auto: native when gocoder is bundled, else docker (dev clones). */
export function resolveTranscoderBackend(env = process.env): TranscoderBackend {
  const raw = (env.MUVIS_TRANSCODER || "auto").trim().toLowerCase();
  if (raw === "docker") return "docker";
  if (raw === "native") return "native";
  return nativeGocoderBin() ? "native" : "docker";
}
