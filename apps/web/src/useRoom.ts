import type { RoomSnapshot, ServerToClient } from "@muvis/protocol";
import { updateClockOffset } from "@muvis/sync";
import { useCallback, useEffect, useRef, useState } from "react";
import { wsUrl } from "./wsUrl";

const STORAGE_KEY = "muvis-session";
const PING_MS = 8_000;

type Status = "idle" | "connecting" | "in_room" | "reconnecting" | "error";

type Stored = {
  memberId?: string;
  name?: string;
  sessionToken?: string;
  pin?: string;
};

export type Playback = {
  playing: boolean;
  time: number;
  updatedAt: number;
  seq: number;
  playAt?: number;
  from: string;
};

function readStored(): Stored {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "{}") as Stored;
  } catch {
    return {};
  }
}

function writeStored(data: Stored) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function useRoom() {
  const wsRef = useRef<WebSocket | null>(null);
  const memberIdRef = useRef<string | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const pinRef = useRef<string | null>(null);
  const nameRef = useRef<string | null>(null);
  const wantRoomRef = useRef(false);
  const intentionalLeaveRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const clockOffsetRef = useRef(0);

  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [reactions, setReactions] = useState<{ id: string; emoji: string; name: string }[]>([]);

  const clearPing = useCallback(() => {
    if (pingTimerRef.current) clearInterval(pingTimerRef.current);
    pingTimerRef.current = null;
  }, []);

  const startPing = useCallback(() => {
    clearPing();
    const beat = () => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping", t0: Date.now() }));
      }
    };
    beat();
    pingTimerRef.current = setInterval(beat, PING_MS);
  }, [clearPing]);

  const resetRoom = useCallback(() => {
    memberIdRef.current = null;
    sessionTokenRef.current = null;
    pinRef.current = null;
    nameRef.current = null;
    setPin(null);
    setMemberId(null);
    setName(null);
    setIsHost(false);
    setSnapshot(null);
    setPlayback(null);
    setReactions([]);
  }, []);

  const send = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }, []);

  const connectRef = useRef<(mode: "create" | "join", joinPin?: string, joinName?: string) => void>(() => {});

  const scheduleReconnect = useCallback(() => {
    if (!wantRoomRef.current || intentionalLeaveRef.current) return;
    const delay = Math.min(12_000, 800 * 2 ** reconnectAttemptRef.current);
    reconnectAttemptRef.current += 1;
    setStatus("reconnecting");
    reconnectTimerRef.current = setTimeout(() => {
      const stored = readStored();
      if (stored.pin) connectRef.current("join", stored.pin, stored.name);
    }, delay);
  }, []);

  const handleMessage = useCallback(
    (msg: ServerToClient) => {
      if (msg.type === "pong") {
        const t2 = Date.now();
        if (typeof msg.t0 === "number" && typeof msg.t1 === "number") {
          const next = updateClockOffset(msg.t0, msg.t1, t2, clockOffsetRef.current);
          clockOffsetRef.current = next;
          setClockOffsetMs(next);
        }
        return;
      }
      if (msg.type === "created" || msg.type === "joined") {
        reconnectAttemptRef.current = 0;
        memberIdRef.current = msg.memberId;
        sessionTokenRef.current = msg.sessionToken;
        pinRef.current = msg.pin;
        nameRef.current = msg.name;
        setPin(msg.pin);
        setMemberId(msg.memberId);
        setName(msg.name);
        setIsHost(msg.type === "created" ? true : msg.isHost);
        setSnapshot(msg.snapshot);
        if (msg.snapshot.local) {
          setPlayback({
            playing: msg.snapshot.local.playing,
            time: msg.snapshot.local.time,
            updatedAt: msg.snapshot.local.updatedAt,
            seq: msg.snapshot.local.seq,
            playAt: msg.snapshot.local.playAt,
            from: "snapshot",
          });
        }
        writeStored({
          memberId: msg.memberId,
          name: msg.name,
          sessionToken: msg.sessionToken,
          pin: msg.pin,
        });
        setStatus("in_room");
        setError(null);
        startPing();
        return;
      }
      if (msg.type === "error") {
        setError(msg.message);
        if (status !== "in_room") setStatus("error");
        return;
      }
      if (msg.type === "room") {
        setSnapshot(msg.snapshot);
        setIsHost(msg.snapshot.hostId === memberIdRef.current);
        if (msg.snapshot.local) {
          const local = msg.snapshot.local;
          setPlayback({
            playing: local.playing,
            time: local.time,
            updatedAt: local.updatedAt,
            seq: local.seq,
            playAt: local.playAt,
            from: "snapshot",
          });
        }
        return;
      }
      if (msg.type === "chat") {
        setSnapshot((prev) => (prev ? { ...prev, chat: [...prev.chat, msg.message].slice(-50) } : prev));
        return;
      }
      if (msg.type === "local_state") {
        setPlayback({
          playing: msg.playing,
          time: msg.time,
          updatedAt: msg.updatedAt,
          seq: msg.seq,
          playAt: msg.playAt,
          from: msg.from,
        });
        setSnapshot((prev) =>
          prev?.local
            ? {
                ...prev,
                local: {
                  ...prev.local,
                  playing: msg.playing,
                  time: msg.time,
                  updatedAt: msg.updatedAt,
                  seq: msg.seq,
                  playAt: msg.playAt,
                },
              }
            : prev
        );
        return;
      }
      if (msg.type === "reaction") {
        const id = `${msg.from}-${Date.now()}`;
        setReactions((prev) => [...prev, { id, emoji: msg.emoji, name: msg.name }].slice(-8));
        setTimeout(() => {
          setReactions((prev) => prev.filter((item) => item.id !== id));
        }, 2400);
        return;
      }
      if (msg.type === "kicked" || msg.type === "room_closed") {
        intentionalLeaveRef.current = true;
        wantRoomRef.current = false;
        sessionStorage.removeItem(STORAGE_KEY);
        resetRoom();
        setStatus("idle");
        setError(msg.reason || (msg.type === "kicked" ? "Te expulsaron" : "La sala se cerró"));
      }
    },
    [resetRoom, startPing, status]
  );

  const handleRef = useRef(handleMessage);
  handleRef.current = handleMessage;

  const connect = useCallback(
    (mode: "create" | "join", joinPin?: string, joinName?: string) => {
      intentionalLeaveRef.current = false;
      wantRoomRef.current = true;
      setStatus((prev) => (prev === "in_room" ? "reconnecting" : "connecting"));
      setError(null);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;
      ws.onmessage = (ev) => {
        try {
          handleRef.current(JSON.parse(String(ev.data)) as ServerToClient);
        } catch {
          /* ignore malformed */
        }
      };
      ws.onopen = () => {
        const stored = readStored();
        if (mode === "create") {
          ws.send(JSON.stringify({ type: "create", name: joinName || stored.name || nameRef.current || undefined }));
          return;
        }
        ws.send(
          JSON.stringify({
            type: "join",
            pin: joinPin || pinRef.current || stored.pin,
            name: joinName || nameRef.current || stored.name,
            memberId: memberIdRef.current || stored.memberId,
            sessionToken: sessionTokenRef.current || stored.sessionToken,
          })
        );
      };
      ws.onclose = () => {
        clearPing();
        if (intentionalLeaveRef.current) return;
        scheduleReconnect();
      };
    },
    [clearPing, scheduleReconnect]
  );

  connectRef.current = connect;

  useEffect(() => {
    return () => {
      intentionalLeaveRef.current = true;
      clearPing();
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [clearPing]);

  const create = (roomName: string) => connect("create", undefined, roomName);
  const join = (roomPin: string, roomName: string) => connect("join", roomPin, roomName);

  const leave = () => {
    intentionalLeaveRef.current = true;
    wantRoomRef.current = false;
    send({ type: "leave" });
    sessionStorage.removeItem(STORAGE_KEY);
    wsRef.current?.close();
    resetRoom();
    setStatus("idle");
  };

  return {
    status,
    error,
    pin,
    memberId,
    name,
    isHost,
    snapshot,
    playback,
    clockOffsetMs,
    reactions,
    create,
    join,
    leave,
    send,
  };
}
