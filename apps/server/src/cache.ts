import fs from "node:fs";
import path from "node:path";

export function cacheMaxAgeMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MUVIS_CACHE_MAX_AGE_HOURS;
  const hours = raw == null || raw.trim() === "" ? 6 : Number(raw);
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  return hours * 60 * 60 * 1000;
}

/**
 * Delete transcode files older than maxAgeMs. Gocoder already wipes kyoo_cache on
 * process start and drops idle streams after a few hours; this covers a container
 * that stays up across several movies. Live segments keep a fresh mtime.
 * Returns how many files and empty directories were removed.
 */
export function sweepTranscodeCache(root: string, maxAgeMs: number, now = Date.now()): number {
  if (maxAgeMs <= 0) return 0;
  const target = path.resolve(root);
  if (!fs.existsSync(target)) return 0;
  let removed = 0;

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        if (full === target) continue;
        try {
          if (fs.readdirSync(full).length === 0) {
            fs.rmdirSync(full);
            removed += 1;
          }
        } catch {
          /* still in use */
        }
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const stat = fs.statSync(full);
        if (now - stat.mtimeMs < maxAgeMs) continue;
        fs.unlinkSync(full);
        removed += 1;
      } catch {
        /* still in use */
      }
    }
  };

  walk(target);
  return removed;
}
