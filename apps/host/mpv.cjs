"use strict";

const { execFileSync, spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const { clientPixels, consumeMessages, encodeCommand, mpvArgs, trackId } = require("./mpv-proto.cjs");
const { createVideoHost } = require("./win-embed.cjs");

const ADMIN_PORT = Number(process.env.MUVIS_ADMIN_PORT || 8788);

let mpvPathCache;
let session = null;
let chain = Promise.resolve();
let epoch = 0;
let deps = { getWindow: () => null, getScale: () => 1 };

function locateMpv() {
  if (process.platform !== "win32") return null;
  const fromEnv = process.env.MPV_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const candidates = [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "mpv", "mpv.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "mpv", "mpv.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "mpv.exe"),
    path.join(process.env.USERPROFILE || "", "scoop", "shims", "mpv.exe"),
  ];
  for (const file of candidates) {
    if (file && fs.existsSync(file)) return file;
  }
  try {
    const out = execFileSync("where.exe", ["mpv"], { encoding: "utf8", windowsHide: true });
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && fs.existsSync(line));
    if (first) return first;
  } catch {
    /* not on PATH */
  }
  return null;
}

function findMpv() {
  if (mpvPathCache !== undefined) return mpvPathCache;
  mpvPathCache = locateMpv();
  return mpvPathCache;
}

function enqueue(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function emit(state) {
  const win = deps.getWindow();
  if (!win || win.isDestroyed()) return;
  win.webContents.send("mpv-state", state);
}

function fetchJson(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          resolve(null);
        }
      });
    });
    req.setTimeout(8000, () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

function playbackUrl(opts) {
  const url = new URL(
    `http://127.0.0.1:${ADMIN_PORT}/api/library/playback/${encodeURIComponent(String(opts.itemId || ""))}`
  );
  if (opts.episodeId) url.searchParams.set("episodeId", String(opts.episodeId));
  if (opts.audioIndex != null && opts.audioIndex !== "") url.searchParams.set("audioIndex", String(opts.audioIndex));
  url.searchParams.set("subtitle", opts.subtitle || "off");
  return url;
}

function validTarget(body) {
  if (!body || typeof body.filePath !== "string" || !body.filePath || /[\r\n]/.test(body.filePath)) return null;
  const audioIndex = Number.isInteger(body.audioIndex) ? body.audioIndex : null;
  const subtitle = body.subtitle;
  if (!subtitle || subtitle.mode === "off") return { filePath: body.filePath, audioIndex, subtitle: { mode: "off" } };
  if (subtitle.mode === "embedded" && Number.isInteger(subtitle.index)) {
    return { filePath: body.filePath, audioIndex, subtitle: { mode: "embedded", index: subtitle.index } };
  }
  if (
    subtitle.mode === "file" &&
    typeof subtitle.filePath === "string" &&
    subtitle.filePath &&
    !/[\r\n]/.test(subtitle.filePath)
  ) {
    return { filePath: body.filePath, audioIndex, subtitle: { mode: "file", filePath: subtitle.filePath } };
  }
  return { filePath: body.filePath, audioIndex, subtitle: { mode: "off" } };
}

function connectPipe(pipeName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    let settled = false;
    const attempt = () => {
      if (settled) return;
      const socket = net.connect(pipeName);
      const retry = () => {
        socket.removeAllListeners();
        socket.destroy();
        if (settled) return;
        if (Date.now() - start > timeoutMs) {
          settled = true;
          reject(new Error("mpv no abrió el canal"));
          return;
        }
        setTimeout(attempt, 80);
      };
      socket.once("connect", () => {
        if (settled) {
          socket.destroy();
          return;
        }
        settled = true;
        socket.removeAllListeners("error");
        resolve(socket);
      });
      socket.once("error", retry);
    };
    attempt();
  });
}

function attachIpc(socket) {
  let buf = "";
  let nextId = 1;
  const pending = new Map();
  const listeners = [];
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buf += chunk;
    const parsed = consumeMessages(buf);
    buf = parsed.rest;
    for (const msg of parsed.messages) {
      if (msg.request_id != null && pending.has(msg.request_id)) {
        const waiter = pending.get(msg.request_id);
        clearTimeout(waiter.timer);
        pending.delete(msg.request_id);
        if (msg.error && msg.error !== "success") waiter.reject(new Error(String(msg.error)));
        else waiter.resolve(msg.data);
      } else {
        for (const fn of listeners) fn(msg);
      }
    }
  });
  return {
    socket,
    request(command) {
      const requestId = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (!pending.has(requestId)) return;
          pending.delete(requestId);
          reject(new Error("mpv no respondió"));
        }, 8000);
        pending.set(requestId, { resolve, reject, timer });
        socket.write(encodeCommand(command, requestId));
      });
    },
    on(fn) {
      listeners.push(fn);
    },
  };
}

function killSession(current) {
  if (!current) return;
  try {
    current.ipc?.socket.destroy();
  } catch {
    /* closed */
  }
  try {
    current.proc?.kill();
  } catch {
    /* exited */
  }
  try {
    current.host?.destroy();
  } catch {
    /* gone */
  }
}

async function applySelection(ipc, target, added) {
  const list = await ipc.request(["get_property", "track-list"]);
  const aid = trackId(list, "audio", target.audioIndex);
  if (aid != null) await ipc.request(["set_property", "aid", aid]);
  if (!target.subtitle || target.subtitle.mode === "off") {
    added.path = "";
    await ipc.request(["set_property", "sid", "no"]);
    return;
  }
  if (target.subtitle.mode === "embedded") {
    added.path = "";
    const sid = trackId(list, "sub", target.subtitle.index);
    await ipc.request(["set_property", "sid", sid != null ? sid : "no"]);
    return;
  }
  if (added.path === target.subtitle.filePath) return;
  await ipc.request(["sub-add", target.subtitle.filePath, "select"]);
  added.path = target.subtitle.filePath;
}

function waitFileLoaded(ipc) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("mpv no cargó el archivo")), 20000);
    ipc.on((msg) => {
      if (msg.event === "file-loaded") {
        clearTimeout(timer);
        resolve();
      } else if (msg.event === "end-file" && msg.reason === "error") {
        clearTimeout(timer);
        reject(new Error("mpv no pudo abrir el archivo"));
      }
    });
  });
}

async function startProcess(passthrough, ticket) {
  const binary = findMpv();
  if (!binary) throw new Error("No está mpv. Instalá mpv (winget install shinchiro.mpv).");
  const win = deps.getWindow();
  let host = null;
  let wid = "";
  if (win && !win.isDestroyed() && process.platform === "win32") {
    try {
      host = createVideoHost(win.getNativeWindowHandle());
      wid = host?.wid || "";
    } catch {
      host = null;
      wid = "";
    }
  }
  const pipeName = `\\\\.\\pipe\\muvis-party-${process.pid}-${ticket}`;
  const proc = spawn(binary, mpvArgs({ pipeName, wid, passthrough }), { windowsHide: true });
  proc.on("exit", (code) => {
    if (session?.proc === proc) {
      emit({ time: 0, paused: true, duration: 0, error: `mpv cerró (${code ?? "?"})` });
    }
  });
  const socket = await connectPipe(pipeName);
  if (ticket !== epoch) {
    socket.destroy();
    proc.kill();
    host?.destroy();
    return null;
  }
  const ipc = attachIpc(socket);
  const state = { time: 0, paused: true, duration: 0, error: null };
  let lastEmit = 0;
  ipc.on((msg) => {
    if (msg.event !== "property-change") return;
    if (msg.name === "time-pos" && typeof msg.data === "number") state.time = msg.data;
    if (msg.name === "pause") state.paused = Boolean(msg.data);
    if (msg.name === "duration" && typeof msg.data === "number") state.duration = msg.data;
    const now = Date.now();
    if (msg.name === "pause" || now - lastEmit > 200) {
      lastEmit = now;
      emit({ ...state });
    }
  });
  try {
    await ipc.request(["observe_property", 1, "time-pos"]);
    await ipc.request(["observe_property", 2, "pause"]);
    await ipc.request(["observe_property", 3, "duration"]);
  } catch (err) {
    socket.destroy();
    proc.kill();
    host?.destroy();
    throw err;
  }
  return { proc, ipc, host, embedded: Boolean(wid), passthrough, filePath: "", added: { path: "" } };
}

async function openNow(opts) {
  const ticket = ++epoch;
  const target = validTarget(await fetchJson(playbackUrl(opts || {})));
  if (ticket !== epoch) return { ok: false, error: "cancelado" };
  if (!target) return { ok: false, error: "No encontré el archivo en la biblioteca" };
  const passthrough = Boolean(opts.passthrough);
  if (session && session.passthrough === passthrough && session.filePath === target.filePath) {
    try {
      await applySelection(session.ipc, target, session.added);
      return { ok: true, embedded: session.embedded };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "No se pudo cambiar la pista" };
    }
  }

  const previous = session;
  session = null;
  killSession(previous);

  let next;
  try {
    next = await startProcess(passthrough, ticket);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "No se pudo iniciar mpv" };
  }
  if (!next || ticket !== epoch) {
    killSession(next);
    return { ok: false, error: "cancelado" };
  }
  session = next;
  const loaded = waitFileLoaded(session.ipc);
  try {
    await session.ipc.request(["loadfile", target.filePath, "replace"]);
    await loaded;
    if (ticket !== epoch) {
      if (session === next) {
        session = null;
        killSession(next);
      }
      return { ok: false, error: "cancelado" };
    }
    await applySelection(session.ipc, target, session.added);
    const time = Number(opts.time);
    if (Number.isFinite(time) && time > 0.4) await session.ipc.request(["seek", time, "absolute"]);
    await session.ipc.request(["set_property", "pause", !opts.playing]);
    session.filePath = target.filePath;
  } catch (err) {
    if (session === next) {
      session = null;
      killSession(next);
    }
    return { ok: false, error: err instanceof Error ? err.message : "mpv no pudo reproducir" };
  }
  return { ok: true, embedded: Boolean(session?.embedded) };
}

async function stopMpv() {
  epoch += 1;
  const current = session;
  session = null;
  killSession(current);
}

function registerMpv(ipcMain, nextDeps) {
  deps = nextDeps;
  ipcMain.handle("mpv-status", () => ({ available: Boolean(findMpv()) }));
  ipcMain.handle("mpv-open", (_event, opts) => enqueue(() => openNow(opts || {})));
  ipcMain.handle("mpv-bounds", (_event, rect) => {
    if (!session?.host || !rect) return;
    const px = clientPixels(rect, deps.getScale());
    const key = `${px.x},${px.y},${px.width},${px.height}`;
    if (key === session.boundsKey) return;
    session.boundsKey = key;
    session.host.setBounds(px);
  });
  ipcMain.handle("mpv-command", (_event, cmd) =>
    enqueue(async () => {
      if (!session?.ipc || !cmd) return;
      try {
        if (typeof cmd.time === "number" && Number.isFinite(cmd.time)) {
          await session.ipc.request(["seek", Math.max(0, cmd.time), "absolute"]);
        }
        if (typeof cmd.pause === "boolean") await session.ipc.request(["set_property", "pause", cmd.pause]);
      } catch {
        /* seek while the file is still opening */
      }
    })
  );
  ipcMain.handle("mpv-close", () => enqueue(() => stopMpv()));
}

module.exports = { registerMpv, stopMpv, findMpv };
