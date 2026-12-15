import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Load repo-root `.env` into process.env without overriding existing vars. */
export function loadEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  let text = "";
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

export function loadRepoEnv(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = process.env.MUVIS_ROOT || path.resolve(here, "../../..");
  loadEnvFile(path.join(root, ".env"));
}
