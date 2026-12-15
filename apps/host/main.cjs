const { app, BrowserWindow, Menu, dialog, ipcMain, screen } = require("electron");
const { registerMpv, stopMpv } = require("./mpv.cjs");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const PORT = Number(process.env.PORT || 8787);
const ADMIN_PORT = Number(process.env.MUVIS_ADMIN_PORT || 8788);

function appRoot() {
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "../..");
}

function loadEnvFile(filePath) {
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

loadEnvFile(path.join(appRoot(), ".env"));

let serverProc = null;
let mainWindow = null;
let quitting = false;

function waitForHealth(timeoutMs = 60_000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(`http://127.0.0.1:${PORT}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        if (Date.now() - start > timeoutMs) return reject(new Error("El server no respondió"));
        setTimeout(tick, 400);
      });
      req.on("error", () => {
        if (Date.now() - start > timeoutMs) return reject(new Error("El server no respondió"));
        setTimeout(tick, 400);
      });
    };
    tick();
  });
}

function startServer() {
  if (serverProc) return;
  const root = appRoot();
  const env = {
    ...process.env,
    PORT: String(PORT),
    MUVIS_ROOT: root,
    MUVIS_DATA: path.join(app.getPath("userData"), "data"),
  };
  let bin = process.execPath;
  let args;
  if (app.isPackaged) {
    env.ELECTRON_RUN_AS_NODE = "1";
    const ffprobeName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
    env.MUVIS_FFPROBE = path.join(process.resourcesPath, "ffprobe", ffprobeName);
    args = [path.join(process.resourcesPath, "apps", "server", "dist", "server.mjs")];
  } else {
    // Unpackaged: spawn real Node. electron.exe without ELECTRON_RUN_AS_NODE
    // opens another Electron UI and never binds :8787 (window stuck on health wait).
    bin = process.env.npm_node_execpath || "node";
    const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
    args = [tsxCli, path.join(root, "apps", "server", "src", "index.ts")];
  }
  serverProc = spawn(bin, args, {
    cwd: root,
    env,
    windowsHide: true,
  });
  serverProc.stdout?.on("data", (chunk) => process.stdout.write(chunk));
  serverProc.stderr?.on("data", (chunk) => process.stderr.write(chunk));
  serverProc.on("error", (err) => {
    console.error("[muvis-host] server spawn failed:", err);
  });
  serverProc.on("exit", (code, signal) => {
    console.error(`[muvis-host] server exited code=${code} signal=${signal}`);
    serverProc = null;
  });
}

function adminPost(pathname, bodyObj, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const body = JSON.stringify(bodyObj);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: ADMIN_PORT,
        path: pathname,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve();
      }
    );
    req.on("error", () => resolve());
    req.on("timeout", () => {
      req.destroy();
      resolve();
    });
    req.write(body);
    req.end();
  });
}

function stopShare() {
  return adminPost("/api/share", { enabled: false }, 2000);
}

function stopTranscoder() {
  // compose down can take a few seconds; don't block quit forever
  return adminPost("/api/transcoder", { enabled: false }, 12_000);
}

async function stopServer() {
  await stopMpv();
  await stopShare();
  await stopTranscoder();
  if (!serverProc || serverProc.killed) return;
  serverProc.kill();
  serverProc = null;
}

async function createWindow() {
  const indexHtml = path.join(appRoot(), "apps", "web", "dist", "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error("Falta la UI. Corré npm run build y después npm run host.");
  }
  startServer();
  await waitForHealth();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: "#000000",
    title: "Muvis Party",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Streaming app: no File/Edit/View chrome unless Alt reveals the auto-hidden bar.
  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.on("enter-full-screen", () => {
    mainWindow?.setMenuBarVisibility(false);
  });
  mainWindow.on("leave-full-screen", () => {
    mainWindow?.setMenuBarVisibility(false);
  });
  await mainWindow.loadURL(`http://127.0.0.1:${PORT}/`);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

registerMpv(ipcMain, {
  getWindow: () => mainWindow,
  getScale: () => {
    if (!mainWindow || mainWindow.isDestroyed()) return 1;
    return screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor || 1;
  },
});

ipcMain.handle("pick-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

ipcMain.handle("set-fullscreen", (_event, enabled) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  mainWindow.setFullScreen(Boolean(enabled));
  mainWindow.setMenuBarVisibility(false);
  return mainWindow.isFullScreen();
});

ipcMain.handle("is-fullscreen", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  return mainWindow.isFullScreen();
});

app.whenReady().then(() => {
  createWindow().catch((err) => {
    dialog.showErrorBox("Muvis Party", err instanceof Error ? err.message : String(err));
    app.quit();
  });
});

app.on("before-quit", (event) => {
  if (quitting) return;
  if (!serverProc) return;
  event.preventDefault();
  quitting = true;
  stopServer().finally(() => app.exit(0));
});
app.on("window-all-closed", () => {
  if (quitting) return;
  quitting = true;
  stopServer().finally(() => {
    if (process.platform !== "darwin") app.quit();
  });
});
