import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Same names gocoder accepts in GOCODER_HWACCEL. */
export type HwName = "disabled" | "nvidia" | "vaapi" | "qsv";

const COOLDOWN_MS = 12 * 60 * 60 * 1000;

export type HwMemory = {
  mode: HwName;
  ok: boolean;
  at: number;
};

let active: HwName | "unknown" = "unknown";

export function activeHw(): HwName | "unknown" {
  return active;
}

export function setActiveHw(mode: HwName | "unknown"): void {
  active = mode;
}

export function resolveHwAccel(input: {
  env?: string;
  nvidia: boolean;
  dri: boolean;
  memory?: HwMemory | null;
  now?: number;
}): HwName {
  const raw = (input.env ?? "auto").trim().toLowerCase();
  if (raw === "disabled" || raw === "cpu" || raw === "none") return "disabled";
  if (raw === "nvidia" || raw === "vaapi" || raw === "qsv") return raw;
  if (raw !== "auto" && raw !== "") return "disabled";

  const now = input.now ?? Date.now();
  const cooled =
    input.memory && !input.memory.ok && now - input.memory.at < COOLDOWN_MS ? input.memory.mode : null;
  if (input.nvidia && cooled !== "nvidia") return "nvidia";
  if (input.dri && cooled !== "vaapi") return "vaapi";
  return "disabled";
}

export function probeNvidia(): boolean {
  try {
    execFileSync("nvidia-smi", ["-L"], { stdio: "ignore", timeout: 4000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function probeDri(): boolean {
  return process.platform !== "win32" && fs.existsSync("/dev/dri/renderD128");
}

export function loadHwMemory(file: string): HwMemory | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<HwMemory>;
    if (parsed.mode !== "disabled" && parsed.mode !== "nvidia" && parsed.mode !== "vaapi" && parsed.mode !== "qsv") {
      return null;
    }
    if (typeof parsed.ok !== "boolean" || typeof parsed.at !== "number") return null;
    return { mode: parsed.mode, ok: parsed.ok, at: parsed.at };
  } catch {
    return null;
  }
}

export function saveHwMemory(file: string, memory: HwMemory): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(memory));
}

export function chooseHwAccel(memoryFile: string): HwName {
  return resolveHwAccel({
    env: process.env.MUVIS_HWACCEL,
    nvidia: probeNvidia(),
    dri: probeDri(),
    memory: loadHwMemory(memoryFile),
  });
}
