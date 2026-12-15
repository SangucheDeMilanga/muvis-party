import { initLibrary, rescan, resolvePlayable, seedDefaultRoots, setAllowlistParents } from "@muvis/library";
import { initHostPrefs } from "./hostPrefs.ts";
import { ADMIN_PORT, type ClientToServer, type ServerToClient } from "@muvis/protocol";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket, type WebSocket as WS } from "ws";
import {
  hlsStreamPath,
  libraryRoot,
  stopTranscoder,
  transcoderHealthy,
  transcoderPhase,
} from "./gocoder.ts";
import { activeHw } from "./hwaccel.ts";
import { ladderLimits } from "./ladder.ts";
import { isLoopbackIp, isTunneledRequest } from "./local.ts";
import { directStreamPath, registerLibraryRoutes, registerMediaRoutes } from "./media.ts";
import { initPrefs } from "./prefs.ts";
import { probeFile } from "./probe.ts";
import { initTrackCache } from "./tracks.ts";
import {
  addChat,
  addSystem,
  checkPinRateLimit,
  createRoom,
  deleteRoom,
  getRoom,
  joinRoom,
  leaveRoom,
  recordFailedPin,
  setBuffering,
  setHostOnly,
  setLocal,
  setMemberName,
  snapshot,
  sweepExpired,
  transferHost,
  updateLocal,
} from "./rooms.ts";
import { getShareStatus, setShareListenPort, startShare, stopShare } from "./share.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

export function repoRoot(): string {
  return process.env.MUVIS_ROOT || path.resolve(here, "../../..");
}

export function dataDir(): string {
  return process.env.MUVIS_DATA || path.join(repoRoot(), "data");
}

export function lanUrls(port: number): string[] {
  const urls = [`http://127.0.0.1:${port}`];
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const net of nets || []) {
      if (net.family === "IPv4" && !net.internal) urls.push(`http://${net.address}:${port}`);
    }
  }
  return urls;
}

const ALLOWED_REACTIONS = new Set(["❤️", "😂", "😮", "👏", "🔥", "😢"]);
const DISCONNECT_GRACE_MS = 20_000;

type Sock = WS & { memberId?: string; pin?: string; ip?: string };

export type Running = {
  port: number;
  adminPort: number;
  close: () => Promise<void>;
};

let libraryReady: Promise<void> | null = null;

function ensureLibrary(): Promise<void> {
  if (!libraryReady) {
    libraryReady = (async () => {
      initLibrary(dataDir());
      initHostPrefs(dataDir());
      initPrefs(dataDir());
      initTrackCache(dataDir());
      setAllowlistParents([libraryRoot()]);
      const defaults = path.join(repoRoot(), "media-default.txt");
      if (fs.existsSync(defaults)) {
        seedDefaultRoots(fs.readFileSync(defaults, "utf8"));
      }
      await rescan();
    })();
  }
  return libraryReady;
}

export async function startServer(port = Number(process.env.PORT || 8787)): Promise<Running> {
  await ensureLibrary();

  const app = express();
  app.use(cors());
  app.use(express.json());

  let livePort = port;
  app.get("/api/health", async (req, res) => {
    const share = getShareStatus();
    const tunneled = isTunneledRequest(req);
    res.json({
      ok: true,
      mode: share.enabled ? "share" : "local",
      port: livePort,
      urls: tunneled ? [] : lanUrls(livePort),
      publicUrl: share.publicUrl,
      pinDigits: share.pinDigits,
      transcoder: await transcoderHealthy(),
      transcoderPhase: transcoderPhase(),
      hwaccel: activeHw(),
      maxHeight: ladderLimits().maxHeight,
      maxBitrate: ladderLimits().maxBitrate,
    });
  });

  app.get("/api/rooms/:pin", (req, res) => {
    const ip = req.socket.remoteAddress || "unknown";
    if (!checkPinRateLimit(ip)) {
      res.status(429).json({ exists: false, error: "Demasiados intentos. Esperá un minuto." });
      return;
    }
    const pin = String(req.params.pin || "").replace(/\D/g, "");
    if (pin.length !== 4 && pin.length !== 6) {
      res.status(400).json({ exists: false, error: "PIN inválido" });
      return;
    }
    const exists = Boolean(getRoom(pin));
    if (!exists) recordFailedPin(ip);
    res.json({ exists });
  });

  registerMediaRoutes(app);

  const clientDist = path.join(repoRoot(), "apps", "web", "dist");
  if (fs.existsSync(path.join(clientDist, "index.html"))) {
    app.use(express.static(clientDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/ws")) return next();
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  const httpServer: Server = createServer(app);
  const sweepTimer = setInterval(sweepExpired, 60_000);
  sweepTimer.unref?.();
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
  const socketsByMember = new Map<string, Sock>();
  const pendingLeaves = new Map<string, ReturnType<typeof setTimeout>>();

  const send = (ws: WS, msg: ServerToClient) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const broadcast = (pin: string, msg: ServerToClient, except?: string) => {
    const room = getRoom(pin);
    if (!room) return;
    for (const member of room.members.values()) {
      if (except && member.id === except) continue;
      const sock = socketsByMember.get(member.id);
      if (sock) send(sock, msg);
    }
  };

  const leaveKey = (pin: string, memberId: string) => `${pin}:${memberId}`;

  const cancelPendingLeave = (pin: string, memberId: string) => {
    const key = leaveKey(pin, memberId);
    const timer = pendingLeaves.get(key);
    if (!timer) return;
    clearTimeout(timer);
    pendingLeaves.delete(key);
  };

  const finalizeLeave = (pin: string, memberId: string) => {
    cancelPendingLeave(pin, memberId);
    const before = getRoom(pin);
    const leaving = before?.members.get(memberId);
    const wasHost = before?.hostId === memberId;
    const sock = socketsByMember.get(memberId);
    if (sock?.pin === pin) socketsByMember.delete(memberId);
    const room = leaveRoom(pin, memberId);
    if (!room) return;
    if (leaving && room.members.size > 0) {
      broadcast(pin, { type: "chat", message: addSystem(room, `${leaving.name} salió`) });
      if (wasHost && room.hostId) {
        const next = room.members.get(room.hostId);
        if (next) broadcast(pin, { type: "chat", message: addSystem(room, `${next.name} es el nuevo host`) });
      }
    }
    broadcast(pin, { type: "member_leave", memberId });
    broadcast(pin, { type: "room", snapshot: snapshot(room) });
    if (room.local) {
      broadcast(pin, {
        type: "local_state",
        playing: room.local.playing,
        time: room.local.time,
        updatedAt: room.local.updatedAt,
        seq: room.local.seq,
        playAt: room.local.playAt,
        from: "room",
      });
    }
  };

  const scheduleLeave = (pin: string, memberId: string) => {
    cancelPendingLeave(pin, memberId);
    const key = leaveKey(pin, memberId);
    const timer = setTimeout(() => {
      pendingLeaves.delete(key);
      const sock = socketsByMember.get(memberId);
      if (sock && sock.pin === pin && sock.readyState === WebSocket.OPEN) return;
      finalizeLeave(pin, memberId);
    }, DISCONNECT_GRACE_MS);
    timer.unref?.();
    pendingLeaves.set(key, timer);
  };

  const broadcastLocal = (pin: string, from: string) => {
    const room = getRoom(pin);
    if (!room?.local) return;
    broadcast(pin, {
      type: "local_state",
      playing: room.local.playing,
      time: room.local.time,
      updatedAt: room.local.updatedAt,
      seq: room.local.seq,
      playAt: room.local.playAt,
      from,
    });
  };

  wss.on("connection", (ws: Sock, req) => {
    ws.ip = req.socket.remoteAddress || "unknown";
    ws.on("message", async (raw) => {
      let msg: ClientToServer;
      try {
        msg = JSON.parse(String(raw)) as ClientToServer;
      } catch {
        return;
      }

      if (msg.type === "ping") {
        send(ws, { type: "pong", t0: msg.t0, t1: Date.now() });
        return;
      }

      if (msg.type === "create") {
        const { room, member } = createRoom(msg.name);
        ws.memberId = member.id;
        ws.pin = room.pin;
        socketsByMember.set(member.id, ws);
        send(ws, {
          type: "created",
          pin: room.pin,
          memberId: member.id,
          name: member.name,
          sessionToken: member.sessionToken,
          snapshot: snapshot(room),
        });
        return;
      }

      if (msg.type === "join") {
        const ip = ws.ip || "unknown";
        if (!checkPinRateLimit(ip)) {
          send(ws, { type: "error", message: "Demasiados intentos. Esperá un minuto." });
          return;
        }
        const result = joinRoom(msg.pin, msg.name, msg.memberId, msg.sessionToken);
        if ("error" in result) {
          recordFailedPin(ip);
          send(ws, { type: "error", message: result.error });
          return;
        }
        const { room, member, reattached } = result;
        cancelPendingLeave(room.pin, member.id);
        ws.memberId = member.id;
        ws.pin = room.pin;
        socketsByMember.set(member.id, ws);
        send(ws, {
          type: "joined",
          pin: room.pin,
          memberId: member.id,
          name: member.name,
          isHost: member.isHost,
          sessionToken: member.sessionToken,
          snapshot: snapshot(room),
        });
        if (!reattached) {
          const sys = addSystem(room, `${member.name} entró`);
          broadcast(room.pin, { type: "chat", message: sys }, member.id);
          broadcast(room.pin, { type: "member_join", member }, member.id);
          broadcast(room.pin, { type: "room", snapshot: snapshot(room) });
        }
        return;
      }

      if (!ws.pin || !ws.memberId) return;
      const pin = ws.pin;
      const memberId = ws.memberId;

      switch (msg.type) {
        case "leave": {
          ws.pin = undefined;
          finalizeLeave(pin, memberId);
          break;
        }
        case "close_room": {
          const room = getRoom(pin);
          if (!room || room.hostId !== memberId) {
            send(ws, { type: "error", message: "Solo el host puede cerrar la sala" });
            break;
          }
          broadcast(pin, { type: "room_closed", reason: "El host cerró la sala" });
          for (const member of room.members.values()) socketsByMember.delete(member.id);
          deleteRoom(pin);
          break;
        }
        case "chat": {
          const room = getRoom(pin);
          const member = room?.members.get(memberId);
          if (!room || !member) return;
          const message = addChat(room, member.name, msg.text);
          if (message) broadcast(pin, { type: "chat", message });
          break;
        }
        case "set_name": {
          const room = getRoom(pin);
          if (!room) return;
          const name = setMemberName(room, memberId, msg.name);
          if (!name) return;
          broadcast(pin, { type: "room", snapshot: snapshot(room) });
          break;
        }
        case "set_host_only": {
          const room = getRoom(pin);
          if (!room || room.hostId !== memberId) return;
          setHostOnly(room, Boolean(msg.enabled));
          broadcast(pin, { type: "room", snapshot: snapshot(room) });
          break;
        }
        case "kick": {
          const room = getRoom(pin);
          if (!room || room.hostId !== memberId) return;
          const target = room.members.get(msg.memberId);
          if (!target || target.id === memberId) return;
          const targetSock = socketsByMember.get(target.id);
          if (targetSock) {
            send(targetSock, { type: "kicked", reason: "El host te expulsó" });
            targetSock.pin = undefined;
            socketsByMember.delete(target.id);
            targetSock.close();
          }
          leaveRoom(pin, target.id);
          const fresh = getRoom(pin);
          if (!fresh) return;
          broadcast(pin, { type: "chat", message: addSystem(fresh, `${target.name} fue expulsado`) });
          broadcast(pin, { type: "member_leave", memberId: target.id });
          broadcast(pin, { type: "room", snapshot: snapshot(fresh) });
          break;
        }
        case "transfer_host": {
          const room = getRoom(pin);
          if (!room) return;
          const target = transferHost(room, memberId, msg.memberId);
          if (!target) {
            send(ws, { type: "error", message: "No se pudo transferir el host" });
            return;
          }
          broadcast(pin, { type: "chat", message: addSystem(room, `${target.name} es el nuevo host`) });
          broadcast(pin, { type: "room", snapshot: snapshot(room) });
          break;
        }
        case "reaction": {
          const room = getRoom(pin);
          const member = room?.members.get(memberId);
          if (!room || !member) return;
          const emoji = String(msg.emoji || "").slice(0, 8);
          if (!ALLOWED_REACTIONS.has(emoji)) return;
          broadcast(pin, { type: "reaction", emoji, from: memberId, name: member.name });
          break;
        }
        case "buffering": {
          const room = getRoom(pin);
          if (!room) return;
          const result = setBuffering(room, memberId, Boolean(msg.buffering));
          if (!result.changed && !msg.buffering) break;
          broadcast(pin, {
            type: "buffering_state",
            buffering: result.roomPaused,
            name: result.name,
            memberId,
          });
          if (msg.buffering && result.roomPaused) {
            broadcast(pin, { type: "chat", message: addSystem(room, `${result.name} está cargando…`) });
            broadcastLocal(pin, "room");
          } else if (!msg.buffering && !result.roomPaused) {
            broadcast(pin, {
              type: "chat",
              message: addSystem(room, result.resumedPlaying ? "Todos listos — reanudando" : "Todos listos"),
            });
            broadcastLocal(pin, "room");
            broadcast(pin, { type: "room", snapshot: snapshot(room) });
          }
          break;
        }
        case "set_local": {
          const room = getRoom(pin);
          if (!room || room.hostId !== memberId) {
            send(ws, { type: "error", message: "Solo el host elige la peli" });
            return;
          }
          const episodeId = msg.episodeId ? String(msg.episodeId) : undefined;
          const playable = resolvePlayable(String(msg.itemId || ""), episodeId);
          if (!playable) {
            send(ws, { type: "error", message: "No está en la biblioteca" });
            return;
          }
          let directPlay = false;
          try {
            directPlay = (await probeFile(playable.filePath)).directPlay;
          } catch {
            directPlay = false;
          }
          const local = setLocal(room, {
            itemId: playable.itemId,
            episodeId: playable.episodeId,
            title: playable.title,
            streamPath: directPlay
              ? directStreamPath(playable.itemId, playable.episodeId)
              : hlsStreamPath(playable.itemId, playable.episodeId),
            directPlay,
          });
          broadcast(pin, { type: "chat", message: addSystem(room, `Poniendo: ${local.title}`) });
          broadcast(pin, { type: "room", snapshot: snapshot(room) });
          break;
        }
        case "local_state": {
          const room = getRoom(pin);
          if (!room?.local) return;
          if (room.hostOnlyControl && room.hostId !== memberId) return;
          const state = updateLocal(room, room.roomPausedForBuffer ? false : Boolean(msg.playing), Number(msg.time));
          if (!state) return;
          broadcast(pin, {
            type: "local_state",
            playing: state.playing,
            time: state.time,
            updatedAt: state.updatedAt,
            seq: state.seq,
            playAt: state.playAt,
            from: memberId,
          });
          break;
        }
        default:
          break;
      }
    });

    ws.on("close", () => {
      if (!ws.pin || !ws.memberId) return;
      const current = socketsByMember.get(ws.memberId);
      if (current && current !== ws) return;
      scheduleLeave(ws.pin, ws.memberId);
    });
  });

  await listen(httpServer, port, "0.0.0.0");

  const address = httpServer.address();
  livePort = typeof address === "object" && address ? address.port : port;
  setShareListenPort(livePort);

  const adminPort = port === 0 ? 0 : Number(process.env.MUVIS_ADMIN_PORT || ADMIN_PORT);
  const admin = await startAdmin(adminPort, () => livePort);

  return {
    port: livePort,
    adminPort: admin.port,
    close: async () => {
      stopShare();
      clearInterval(sweepTimer);
      for (const timer of pendingLeaves.values()) clearTimeout(timer);
      pendingLeaves.clear();
      wss.close();
      await admin.close();
      await closeHttp(httpServer);
    },
  };
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
}

function closeHttp(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

/** Pages the host opens on this PC may call the admin port. Public tunnel origins may not. */
function adminCors(req: Request, res: Response, next: NextFunction): void {
  const origin = req.header("origin");
  if (origin && isHostPageOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type");
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
}

function isHostPageOrigin(origin: string): boolean {
  let hostname = "";
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    hostname = url.hostname;
  } catch {
    return false;
  }
  if (isLoopbackIp(hostname)) return true;
  if (hostname.startsWith("10.")) return true;
  if (hostname.startsWith("192.168.")) return true;
  const match = /^172\.(\d+)\./.exec(hostname);
  if (!match) return false;
  const second = Number(match[1]);
  return second >= 16 && second <= 31;
}

function startAdmin(adminPort: number, partyPort: () => number): Promise<{ port: number; close: () => Promise<void> }> {
  const admin = express();
  admin.use(adminCors);
  admin.use(express.json());
  registerLibraryRoutes(admin);

  admin.get("/api/share", (_req, res) => {
    res.json(getShareStatus());
  });

  admin.post("/api/share", async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    if (enabled) {
      const indexHtml = path.join(repoRoot(), "apps", "web", "dist", "index.html");
      if (!fs.existsSync(indexHtml)) {
        res.status(500).json({
          ...getShareStatus(),
          enabled: false,
          error: "Falta la UI buildeada. Abrí Muvis Party con el launcher (o npm run build y npm run host).",
        });
        return;
      }
    }
    setShareListenPort(partyPort());
    const status = enabled ? await startShare() : stopShare();
    res.status(status.error && enabled ? 500 : 200).json(status);
  });

  admin.post("/api/transcoder", async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    if (enabled) {
      res.status(400).json({ ok: false, error: "El transcoder se levanta solo al abrir la app" });
      return;
    }
    await stopTranscoder();
    res.json({ ok: true, transcoder: await transcoderHealthy() });
  });

  const adminHttp = createServer(admin);
  return listen(adminHttp, adminPort, "127.0.0.1").then(() => {
    const address = adminHttp.address();
    const bound = typeof address === "object" && address ? address.port : adminPort;
    return { port: bound, close: () => closeHttp(adminHttp) };
  });
}
