import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  console.error("El empaquetado de Muvis Party es para Windows.");
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "apps", "server", "package.json"));
const bin = require("ffprobe-static").path;
const dest = path.join(root, "apps", "host", "build", "ffprobe.exe");
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(bin, dest);
console.log(dest);
