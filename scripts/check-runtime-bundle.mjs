import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const build = path.join(root, "apps", "host", "build");
const needed = [
  path.join(build, "transcoder", "gocoder.exe"),
  path.join(build, "transcoder", "ffmpeg.exe"),
  path.join(build, "postgres", "bin", "postgres.exe"),
  path.join(build, "cloudflared", "cloudflared.exe"),
  path.join(build, "ffprobe.exe"),
];

const missing = needed.filter((p) => !fs.existsSync(p));
if (missing.length) {
  console.error("Falta el runtime embebido. Corré: npm run bundle:runtime");
  for (const p of missing) console.error("  -", path.relative(root, p));
  process.exit(1);
}
console.log("Runtime bundle OK");
