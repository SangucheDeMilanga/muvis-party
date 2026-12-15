import type { Request } from "express";

export function isLoopbackIp(ip: string): boolean {
  const norm = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  return norm === "127.0.0.1" || norm === "::1" || norm === "localhost";
}

/** True when the TCP peer is this machine (Electron / host UI). */
export function isLoopbackRequest(req: Request): boolean {
  return isLoopbackIp(req.socket.remoteAddress || "");
}

/**
 * cloudflared connects from 127.0.0.1, so loopback alone does not mean "this PC's UI".
 * Quick tunnels set Cloudflare headers; other proxies set a non-loopback X-Forwarded-For.
 */
export function isTunneledRequest(req: Request): boolean {
  if (req.header("cf-connecting-ip") || req.header("cf-ray")) return true;
  const forwarded = req.header("x-forwarded-for");
  if (!forwarded) return false;
  const first = forwarded.split(",")[0]?.trim() || "";
  return first.length > 0 && !isLoopbackIp(first);
}

export function requireLoopback(req: Request): boolean {
  return isLoopbackRequest(req);
}
