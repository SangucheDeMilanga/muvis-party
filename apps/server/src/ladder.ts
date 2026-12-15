/** Kyoo videoquality.go MaxBitrate / Height. HLS BANDWIDTH is bits/s. */
const LADDER = [
  { token: "240p", height: 240, bitrate: 700_000 },
  { token: "360p", height: 360, bitrate: 1_400_000 },
  { token: "480p", height: 480, bitrate: 2_100_000 },
  { token: "720p", height: 720, bitrate: 4_000_000 },
  { token: "1080p", height: 1080, bitrate: 8_000_000 },
  { token: "1440p", height: 1440, bitrate: 12_000_000 },
  { token: "4k", height: 2160, bitrate: 28_000_000 },
  { token: "8k", height: 4320, bitrate: 40_000_000 },
] as const;

const TOKENS = new Set<string>(LADDER.map((rung) => rung.token));

export type LadderLimits = {
  /** 0 = no height cap. */
  maxHeight: number;
  /** 0 = no bitrate cap. Bits/s, same unit as #EXT-X-STREAM-INF BANDWIDTH. */
  maxBitrate: number;
};

function parseLimit(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

/** Party default: 1080p / 8 Mbps, Kyoo's 1080p rung. */
export function ladderLimits(env: NodeJS.ProcessEnv = process.env): LadderLimits {
  return {
    maxHeight: parseLimit(env.MUVIS_MAX_HEIGHT, 1080),
    maxBitrate: parseLimit(env.MUVIS_MAX_BITRATE, 8_000_000),
  };
}

export function videoQualityToken(rest: string): string | null {
  const pathOnly = rest.split("?")[0].replace(/^\/+/, "");
  if (pathOnly.startsWith("audio/")) return null;
  const match = /^(\d+)\/(240p|360p|480p|720p|1080p|1440p|4k|8k|original|transcode)\//.exec(pathOnly);
  return match ? match[2] : null;
}

function uncapped(limits: LadderLimits): boolean {
  return limits.maxHeight <= 0 && limits.maxBitrate <= 0;
}

function tokenOver(token: string, limits: LadderLimits): boolean {
  const rung = LADDER.find((item) => item.token === token);
  if (!rung) return false;
  if (limits.maxHeight > 0 && rung.height > limits.maxHeight) return true;
  if (limits.maxBitrate > 0 && rung.bitrate > limits.maxBitrate) return true;
  return false;
}

/** Named rungs the proxy will start. Absurd caps still keep 240p so the ladder is not empty. */
export function allowedVideoTokens(limits: LadderLimits): Set<string> {
  if (uncapped(limits)) return new Set(TOKENS);
  const ok = LADDER.filter((rung) => !tokenOver(rung.token, limits)).map((rung) => rung.token);
  if (ok.length) return new Set(ok);
  return new Set([LADDER[0].token]);
}

export function qualityAllowed(rest: string, limits: LadderLimits = ladderLimits()): boolean {
  const token = videoQualityToken(rest);
  if (!token || token === "original" || token === "transcode") return true;
  return allowedVideoTokens(limits).has(token);
}

function variantOverCap(inf: string, limits: LadderLimits): boolean {
  if (limits.maxHeight > 0) {
    const res = /RESOLUTION=\d+x(\d+)/.exec(inf);
    if (res && Number(res[1]) > limits.maxHeight) return true;
  }
  if (limits.maxBitrate > 0) {
    const bw = /BANDWIDTH=(\d+)/.exec(inf);
    if (bw && Number(bw[1]) > limits.maxBitrate) return true;
  }
  return false;
}

function keepVariant(inf: string, uri: string, limits: LadderLimits): boolean {
  if (uncapped(limits)) return true;
  const token = videoQualityToken(uri);
  if (token && token !== "original" && token !== "transcode") return allowedVideoTokens(limits).has(token);
  return !variantOverCap(inf, limits);
}

function keepMedia(line: string, limits: LadderLimits): boolean {
  if (!line.startsWith("#EXT-X-MEDIA:") || !line.includes("TYPE=VIDEO")) return true;
  if (uncapped(limits)) return true;
  const uri = /URI="([^"]+)"/.exec(line);
  if (!uri) return true;
  const token = videoQualityToken(uri[1]);
  if (token && token !== "original" && token !== "transcode") return allowedVideoTokens(limits).has(token);
  return true;
}

/** Drop video rungs above the party cap. Audio renditions stay. */
export function filterMasterPlaylist(body: string, limits: LadderLimits): string {
  if (uncapped(limits)) return body;
  const newline = body.includes("\r\n") ? "\r\n" : "\n";
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const next = lines[i + 1] ?? "";
      const uri = next.startsWith("#") ? "" : next;
      if (uri && !next.startsWith("#")) i += 1;
      if (keepVariant(line, uri, limits)) {
        out.push(line);
        if (uri) out.push(uri);
      }
      continue;
    }
    if (!keepMedia(line, limits)) continue;
    out.push(line);
  }
  return out.join(newline);
}
