import type { ChatMessage, LocalState, PublicMember, RoomSnapshot } from "@muvis/protocol";
import { PLAY_AT_LEAD_MS } from "@muvis/sync";
import { nanoid } from "nanoid";

type Member = PublicMember & { sessionToken: string };

type Room = {
  pin: string;
  streamToken: string;
  createdAt: number;
  lastActive: number;
  hostId: string | null;
  hostOnlyControl: boolean;
  bufferingMembers: Map<string, number>;
  roomPausedForBuffer: boolean;
  playingBeforeBuffer: boolean | null;
  members: Map<string, Member>;
  local: LocalState | null;
  chat: ChatMessage[];
};

const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const EMPTY_ROOM_GRACE_MS = 3 * 60 * 1000;
const MAX_CHAT = 100;
const MAX_PIN_ATTEMPTS = 12;
const PIN_WINDOW_MS = 60_000;
const MEMBER_ID_RE = /^[A-Za-z0-9_-]{8,21}$/;
const PIN_LAN_DIGITS = 4;
const PIN_PUBLIC_DIGITS = 6;

const rooms = new Map<string, Room>();
const emptyRoomTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pinAttempts = new Map<string, number[]>();
const streamTokens = new Map<string, string>();
let pinDigits = PIN_LAN_DIGITS;

function cancelEmptyRoomTimer(pin: string): void {
  const timer = emptyRoomTimers.get(pin);
  if (!timer) return;
  clearTimeout(timer);
  emptyRoomTimers.delete(pin);
}

function scheduleEmptyRoomDeletion(pin: string): void {
  cancelEmptyRoomTimer(pin);
  const timer = setTimeout(() => {
    emptyRoomTimers.delete(pin);
    const room = rooms.get(pin);
    if (room && room.members.size === 0) {
      streamTokens.delete(room.streamToken);
      rooms.delete(pin);
    }
  }, EMPTY_ROOM_GRACE_MS);
  emptyRoomTimers.set(pin, timer);
}

export function setPublicPinMode(enabled: boolean): void {
  pinDigits = enabled ? PIN_PUBLIC_DIGITS : PIN_LAN_DIGITS;
}

export function currentPinDigits(): number {
  return pinDigits;
}

function randomPin(): string {
  const max = 10 ** pinDigits;
  for (let i = 0; i < 80; i++) {
    const pin = String(Math.floor(Math.random() * max)).padStart(pinDigits, "0");
    if (!rooms.has(pin)) return pin;
  }
  throw new Error("No hay PINs libres");
}

function normalizePin(pin: string): string | null {
  const normalized = String(pin || "").replace(/\D/g, "");
  if (normalized.length !== PIN_LAN_DIGITS && normalized.length !== PIN_PUBLIC_DIGITS) return null;
  return normalized;
}

function defaultName(): string {
  return `Invitado-${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;
}

function sanitizeMemberId(id?: string): string | null {
  if (!id || !MEMBER_ID_RE.test(id)) return null;
  return id;
}

function oldestMember(room: Room): Member | undefined {
  return [...room.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
}

function toPublic(member: Member): PublicMember {
  return {
    id: member.id,
    name: member.name,
    isHost: member.isHost,
    joinedAt: member.joinedAt,
  };
}

export function snapshot(room: Room): RoomSnapshot {
  return {
    pin: room.pin,
    streamToken: room.streamToken,
    members: [...room.members.values()].map(toPublic),
    hostId: room.hostId,
    mediaMode: room.local ? "local" : "none",
    local: room.local,
    chat: room.chat.slice(-50),
    hostOnlyControl: room.hostOnlyControl,
    roomPausedForBuffer: room.roomPausedForBuffer,
  };
}

export function createRoom(name?: string): { room: Room; member: Member } {
  const pin = randomPin();
  const streamToken = nanoid(32);
  const member: Member = {
    id: nanoid(10),
    name: (name?.trim() || defaultName()).slice(0, 24),
    isHost: true,
    joinedAt: Date.now(),
    sessionToken: nanoid(24),
  };
  const room: Room = {
    pin,
    streamToken,
    createdAt: Date.now(),
    lastActive: Date.now(),
    hostId: member.id,
    hostOnlyControl: true,
    bufferingMembers: new Map(),
    roomPausedForBuffer: false,
    playingBeforeBuffer: null,
    members: new Map([[member.id, member]]),
    local: null,
    chat: [],
  };
  rooms.set(pin, room);
  streamTokens.set(streamToken, pin);
  return { room, member };
}

/** True when token matches an active room's streamToken. */
export function isValidStreamToken(token: string | undefined | null): boolean {
  if (!token || token.length < 16) return false;
  return streamTokens.has(token);
}

export function checkPinRateLimit(ip: string): boolean {
  const now = Date.now();
  const list = (pinAttempts.get(ip) || []).filter((t) => now - t < PIN_WINDOW_MS);
  pinAttempts.set(ip, list);
  return list.length < MAX_PIN_ATTEMPTS;
}

export function recordFailedPin(ip: string): void {
  const list = pinAttempts.get(ip) || [];
  list.push(Date.now());
  pinAttempts.set(ip, list);
}

export function joinRoom(
  pin: string,
  name?: string,
  preferredMemberId?: string,
  sessionToken?: string
): { room: Room; member: Member; reattached: boolean } | { error: string } {
  const normalized = normalizePin(pin);
  if (!normalized) return { error: "PIN inválido" };
  const room = rooms.get(normalized);
  if (!room) return { error: "Sala no encontrada" };
  cancelEmptyRoomTimer(normalized);
  room.lastActive = Date.now();

  const preferred = sanitizeMemberId(preferredMemberId);
  if (preferred && room.members.has(preferred)) {
    const existing = room.members.get(preferred)!;
    if (!sessionToken || sessionToken !== existing.sessionToken) {
      return { error: "Ese asiento ya está ocupado" };
    }
    if (name?.trim()) existing.name = name.trim().slice(0, 24);
    existing.isHost = room.hostId === preferred;
    return { room, member: existing, reattached: true };
  }

  let memberId = preferred && !room.members.has(preferred) ? preferred : nanoid(10);
  if (room.members.has(memberId)) memberId = nanoid(10);
  const becomeHost = room.members.size === 0 || !room.hostId;
  const member: Member = {
    id: memberId,
    name: (name?.trim() || defaultName()).slice(0, 24),
    isHost: becomeHost,
    joinedAt: Date.now(),
    sessionToken: nanoid(24),
  };
  if (becomeHost) room.hostId = memberId;
  room.members.set(memberId, member);
  return { room, member, reattached: false };
}

export function getRoom(pin: string): Room | undefined {
  const normalized = normalizePin(pin) || pin;
  return rooms.get(normalized);
}

export function touch(room: Room): void {
  room.lastActive = Date.now();
}

export function leaveRoom(pin: string, memberId: string): Room | undefined {
  const room = rooms.get(pin);
  if (!room) return;
  const wasBuffering = room.bufferingMembers.has(memberId);
  room.members.delete(memberId);
  room.bufferingMembers.delete(memberId);
  if (wasBuffering && room.bufferingMembers.size === 0 && room.roomPausedForBuffer) {
    const resume = room.playingBeforeBuffer === true;
    room.roomPausedForBuffer = false;
    room.playingBeforeBuffer = null;
    if (room.local && resume) {
      const stamp = stampPlayback(false, true, room.local.seq);
      room.local = { ...room.local, playing: true, ...stamp };
    }
  }
  if (room.hostId === memberId) {
    const next = oldestMember(room);
    room.hostId = next?.id ?? null;
    if (next) next.isHost = true;
    for (const member of room.members.values()) member.isHost = member.id === room.hostId;
  }
  touch(room);
  if (room.members.size === 0) scheduleEmptyRoomDeletion(pin);
  return room;
}

export function deleteRoom(pin: string): void {
  cancelEmptyRoomTimer(pin);
  const room = rooms.get(pin);
  if (room) streamTokens.delete(room.streamToken);
  rooms.delete(pin);
}

export function addChat(room: Room, name: string, text: string): ChatMessage | null {
  const clean = text.trim().slice(0, 500);
  if (!clean) return null;
  const message: ChatMessage = { id: nanoid(10), name, text: clean, at: Date.now(), kind: "user" };
  room.chat.push(message);
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
  touch(room);
  return message;
}

export function addSystem(room: Room, text: string): ChatMessage {
  const message: ChatMessage = {
    id: nanoid(10),
    name: "sala",
    text,
    at: Date.now(),
    kind: "system",
  };
  room.chat.push(message);
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
  touch(room);
  return message;
}

export function setMemberName(room: Room, memberId: string, name: string): string | null {
  const member = room.members.get(memberId);
  if (!member) return null;
  member.name = name.trim().slice(0, 24) || member.name;
  touch(room);
  return member.name;
}

export function setHostOnly(room: Room, enabled: boolean): void {
  room.hostOnlyControl = enabled;
  touch(room);
}

export function transferHost(room: Room, fromId: string, toId: string): Member | null {
  if (room.hostId !== fromId) return null;
  const target = room.members.get(toId);
  if (!target || target.id === fromId) return null;
  room.hostId = target.id;
  for (const member of room.members.values()) member.isHost = member.id === target.id;
  touch(room);
  return target;
}

function nextSeq(prev?: number): number {
  return (typeof prev === "number" && Number.isFinite(prev) ? prev : 0) + 1;
}

function stampPlayback(
  prevPlaying: boolean | undefined,
  playing: boolean,
  prevSeq: number | undefined,
  prevTime?: number,
  time?: number
): { seq: number; updatedAt: number; playAt?: number } {
  const now = Date.now();
  const seekJump =
    typeof prevTime === "number" && typeof time === "number" && Math.abs(time - prevTime) > 1;
  const transportChange = prevPlaying !== playing;
  const seq = transportChange || seekJump || prevSeq === undefined ? nextSeq(prevSeq) : prevSeq;
  if (!playing) return { seq, updatedAt: now, playAt: undefined };
  if (!prevPlaying || seekJump) return { seq, updatedAt: now, playAt: now + PLAY_AT_LEAD_MS };
  // Heartbeats move `time` forward, so the old play anchor must not stay.
  return { seq, updatedAt: now, playAt: undefined };
}

export function setLocal(
  room: Room,
  data: Omit<LocalState, "playing" | "time" | "updatedAt" | "seq" | "playAt">
): LocalState {
  room.local = {
    ...data,
    playing: false,
    time: 0,
    updatedAt: Date.now(),
    seq: nextSeq(room.local?.seq),
  };
  room.playingBeforeBuffer = null;
  room.bufferingMembers.clear();
  room.roomPausedForBuffer = false;
  touch(room);
  return room.local;
}

export function updateLocal(room: Room, playing: boolean, time: number): LocalState | null {
  if (!room.local) return null;
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  const forcedPlaying = room.roomPausedForBuffer ? false : playing;
  const stamp = stampPlayback(room.local.playing, forcedPlaying, room.local.seq, room.local.time, safeTime);
  room.local = {
    ...room.local,
    playing: forcedPlaying,
    time: safeTime,
    seq: stamp.seq,
    updatedAt: stamp.updatedAt,
    playAt: stamp.playAt,
  };
  touch(room);
  return room.local;
}

export function setBuffering(
  room: Room,
  memberId: string,
  buffering: boolean
): { changed: boolean; roomPaused: boolean; name?: string; resumedPlaying?: boolean } {
  const member = room.members.get(memberId);
  if (!member) return { changed: false, roomPaused: room.roomPausedForBuffer };
  const wasPaused = room.roomPausedForBuffer;
  if (buffering) room.bufferingMembers.set(memberId, Date.now());
  else room.bufferingMembers.delete(memberId);
  room.roomPausedForBuffer = room.bufferingMembers.size > 0;

  let resumedPlaying = false;
  if (room.roomPausedForBuffer && !wasPaused) {
    room.playingBeforeBuffer = room.local?.playing === true;
    if (room.local) {
      const stamp = stampPlayback(true, false, room.local.seq, room.local.time, room.local.time);
      room.local = { ...room.local, playing: false, seq: stamp.seq, updatedAt: stamp.updatedAt, playAt: undefined };
    }
  } else if (!room.roomPausedForBuffer && wasPaused) {
    resumedPlaying = room.playingBeforeBuffer === true;
    room.playingBeforeBuffer = null;
    if (resumedPlaying && room.local) {
      const stamp = stampPlayback(false, true, room.local.seq, room.local.time, room.local.time);
      room.local = {
        ...room.local,
        playing: true,
        seq: stamp.seq,
        updatedAt: stamp.updatedAt,
        playAt: stamp.playAt,
      };
    }
  }

  touch(room);
  return {
    changed: wasPaused !== room.roomPausedForBuffer || buffering,
    roomPaused: room.roomPausedForBuffer,
    name: member.name,
    resumedPlaying,
  };
}

export function sweepExpired(): void {
  const now = Date.now();
  for (const [pin, room] of rooms) {
    if (now - room.lastActive > ROOM_TTL_MS) {
      cancelEmptyRoomTimer(pin);
      streamTokens.delete(room.streamToken);
      rooms.delete(pin);
    }
  }
}

export function resetRoomsForTests(): void {
  for (const timer of emptyRoomTimers.values()) clearTimeout(timer);
  emptyRoomTimers.clear();
  rooms.clear();
  streamTokens.clear();
  pinAttempts.clear();
  pinDigits = PIN_LAN_DIGITS;
}

export type { Member, Room };
