import { spawn, type ChildProcess } from "node:child_process";
import { currentPinDigits, setPublicPinMode } from "./rooms.ts";
import { bundledCloudflared } from "./runtimePaths.ts";

export type ShareStatus = {
  enabled: boolean;
  publicUrl: string | null;
  error: string | null;
  pinDigits: number;
};

let tunnel: ChildProcess | null = null;
let publicUrl: string | null = null;
let lastError: string | null = null;
let listenPort = 8787;

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

export function setShareListenPort(port: number): void {
  listenPort = port;
}

export function getShareStatus(): ShareStatus {
  return {
    enabled: Boolean(tunnel && !tunnel.killed),
    publicUrl,
    error: lastError,
    pinDigits: currentPinDigits(),
  };
}

function clearTunnel(): void {
  tunnel = null;
  publicUrl = null;
  setPublicPinMode(false);
}

function killTunnel(proc: ChildProcess): void {
  const pid = proc.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    return;
  }
  proc.kill();
}

export function stopShare(): ShareStatus {
  if (tunnel) killTunnel(tunnel);
  clearTunnel();
  lastError = null;
  return getShareStatus();
}

export function startShare(): Promise<ShareStatus> {
  if (tunnel && !tunnel.killed) {
    return Promise.resolve(getShareStatus());
  }

  lastError = null;
  publicUrl = null;
  setPublicPinMode(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (status: ShareStatus) => {
      if (settled) return;
      settled = true;
      resolve(status);
    };

    let proc: ChildProcess;
    const bin = bundledCloudflared() || "cloudflared";
    try {
      proc = spawn(
        bin,
        ["tunnel", "--url", `http://127.0.0.1:${listenPort}`, "--no-autoupdate"],
        {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
    } catch (err) {
      lastError = err instanceof Error ? err.message : "No se pudo iniciar cloudflared";
      setPublicPinMode(false);
      finish(getShareStatus());
      return;
    }

    tunnel = proc;
    const timer = setTimeout(() => {
      if (!publicUrl) {
        lastError = "cloudflared no publicó URL a tiempo.";
        stopShare();
        finish(getShareStatus());
      }
    }, 45_000);
    timer.unref?.();

    const onChunk = (chunk: Buffer | string) => {
      const text = String(chunk);
      process.stdout.write(text);
      const match = URL_RE.exec(text);
      if (match && !publicUrl) {
        publicUrl = match[0].replace(/\/$/, "");
        lastError = null;
        clearTimeout(timer);
        finish(getShareStatus());
      }
    };

    proc.stdout?.on("data", onChunk);
    proc.stderr?.on("data", onChunk);
    proc.on("error", (err) => {
      lastError =
        err.message.includes("ENOENT")
          ? "No encontré cloudflared embebido. En release corré npm run bundle:runtime; en dev también podés tenerlo en el PATH."
          : err.message;
      clearTimeout(timer);
      clearTunnel();
      finish(getShareStatus());
    });
    proc.on("exit", () => {
      clearTimeout(timer);
      if (tunnel === proc) {
        clearTunnel();
        if (!settled) {
          lastError = lastError || "El tunnel se cerró";
          finish(getShareStatus());
        }
      }
    });
  });
}
