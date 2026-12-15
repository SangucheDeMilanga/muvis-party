import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { nativePostgresBinDir } from "./runtimePaths.ts";

const PG_PORT = Number(process.env.MUVIS_PG_PORT || 55432);

let started = false;

export function nativePostgresUrl(): string {
  return `postgres://muvis@127.0.0.1:${PG_PORT}/muvis?sslmode=disable`;
}

export function postgresDataDir(dataRoot: string): string {
  return path.join(dataRoot, "postgres-data");
}

function bin(name: string): string {
  const dir = nativePostgresBinDir();
  if (!dir) throw new Error("Postgres embebido no encontrado (corré npm run bundle:runtime)");
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  return path.join(dir, exe);
}

function run(file: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 60_000): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn(file, args, {
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      proc.kill();
      resolve(1);
    }, timeoutMs);
    proc.stdout?.on("data", (c) => process.stdout.write(c));
    proc.stderr?.on("data", (c) => process.stderr.write(c));
    proc.on("error", () => {
      clearTimeout(timer);
      resolve(1);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

function pgEnv(): NodeJS.ProcessEnv {
  const dir = nativePostgresBinDir()!;
  const pathKey = process.platform === "win32" ? "Path" : "PATH";
  return {
    ...process.env,
    [pathKey]: `${dir}${path.delimiter}${process.env[pathKey] || process.env.PATH || ""}`,
    PGUSER: "muvis",
  };
}

async function ensureCluster(dataDir: string): Promise<boolean> {
  fs.mkdirSync(path.dirname(dataDir), { recursive: true });
  if (fs.existsSync(path.join(dataDir, "PG_VERSION"))) return true;
  console.log("Inicializando Postgres embebido…");
  const code = await run(
    bin("initdb"),
    ["-D", dataDir, "-U", "muvis", "-A", "trust", "-E", "UTF8", "--locale=C"],
    pgEnv()
  );
  if (code !== 0) return false;

  const conf = path.join(dataDir, "postgresql.conf");
  try {
    let text = fs.readFileSync(conf, "utf8");
    if (!text.includes("muvis-party-port")) {
      text += `\n# muvis-party-port\nport = ${PG_PORT}\nlisten_addresses = '127.0.0.1'\n`;
      fs.writeFileSync(conf, text);
    }
  } catch {
    /* pg_ctl -o still sets port */
  }
  const hba = path.join(dataDir, "pg_hba.conf");
  try {
    let hbaText = fs.readFileSync(hba, "utf8");
    if (!hbaText.includes("muvis-party-local")) {
      hbaText =
        "# muvis-party-local\nhost all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n" + hbaText;
      fs.writeFileSync(hba, hbaText);
    }
  } catch {
    /* initdb -A trust is enough for local sockets */
  }
  return true;
}

async function postgresAlreadyRunning(dataDir: string): Promise<boolean> {
  const code = await run(bin("pg_ctl"), ["-D", dataDir, "status"], pgEnv(), 8_000);
  return code === 0;
}

/** True when something already answers on our loopback Postgres port (even another data dir). */
async function postgresAcceptingConnections(): Promise<boolean> {
  const code = await run(
    bin("psql"),
    ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "muvis", "-d", "postgres", "-c", "SELECT 1;"],
    pgEnv(),
    5_000
  );
  return code === 0;
}

export async function startNativePostgres(dataRoot: string): Promise<boolean> {
  if (!nativePostgresBinDir()) {
    console.log("No hay Postgres embebido en apps/host/build/postgres.");
    return false;
  }
  if (started) return true;

  const dataDir = postgresDataDir(dataRoot);
  if (!(await ensureCluster(dataDir))) {
    console.log("initdb del Postgres embebido falló.");
    return false;
  }

  if (await postgresAlreadyRunning(dataDir) || (await postgresAcceptingConnections())) {
    console.log(`Postgres embebido ya respondía en 127.0.0.1:${PG_PORT}`);
  } else {
    const logFile = path.join(dataRoot, `postgres-${process.pid}.log`);
    const code = await run(
      bin("pg_ctl"),
      ["-D", dataDir, "-l", logFile, "-o", `-p ${PG_PORT} -h 127.0.0.1`, "start", "-w"],
      pgEnv(),
      90_000
    );
    if (code !== 0) {
      // Race: another Muvis/dev instance may already own the port.
      if ((await postgresAlreadyRunning(dataDir)) || (await postgresAcceptingConnections())) {
        console.log(`Postgres embebido quedó arriba en 127.0.0.1:${PG_PORT}`);
      } else {
        console.log("pg_ctl start falló. Mirá", logFile);
        return false;
      }
    } else {
      console.log(`Postgres embebido en 127.0.0.1:${PG_PORT}`);
    }
  }

  // Ignore failure when the database already exists.
  await run(
    bin("psql"),
    ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "muvis", "-d", "postgres", "-c", "CREATE DATABASE muvis;"],
    pgEnv(),
    15_000
  );
  started = true;
  return true;
}

export async function stopNativePostgres(dataRoot: string): Promise<void> {
  if (!nativePostgresBinDir()) return;
  const dataDir = postgresDataDir(dataRoot);
  if (!fs.existsSync(path.join(dataDir, "PG_VERSION"))) return;
  console.log("Bajando Postgres embebido…");
  await run(bin("pg_ctl"), ["-D", dataDir, "stop", "-m", "fast", "-w"], pgEnv());
  started = false;
}
