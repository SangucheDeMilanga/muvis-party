"use strict";

/** One mpv JSON IPC message, newline terminated. */
function encodeCommand(command, requestId) {
  return JSON.stringify({ command, request_id: requestId }) + "\n";
}

/** Split a TCP/pipe buffer into complete JSON messages. The tail may be partial. */
function consumeMessages(buffer) {
  const lines = String(buffer).split("\n");
  const rest = lines.pop() ?? "";
  const messages = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      messages.push(JSON.parse(trimmed));
    } catch {
      // mpv sometimes prints a non-JSON line; skip it.
    }
  }
  return { rest, messages };
}

/**
 * mpv `aid` / `sid` are its own ids. Our menus use the nth audio or subtitle
 * stream (ffprobe order), which is `ff-index` sorted within that type.
 */
function trackId(trackList, type, kindIndex) {
  if (!Array.isArray(trackList) || kindIndex == null || kindIndex < 0) return null;
  const tracks = trackList
    .filter((track) => track && track.type === type && Number.isFinite(track["ff-index"]))
    .sort((a, b) => a["ff-index"] - b["ff-index"]);
  const hit = tracks[kindIndex];
  if (!hit || !Number.isFinite(hit.id)) return null;
  return hit.id;
}

function mpvArgs({ pipeName, wid, passthrough }) {
  const args = [
    "--idle=yes",
    "--keep-open=yes",
    "--fullscreen=no",
    "--no-terminal",
    "--no-input-default-bindings",
    "--osc=no",
    "--osd-level=1",
    "--hwdec=auto-safe",
    "--vo=gpu",
    `--input-ipc-server=${pipeName}`,
  ];
  if (wid) args.push(`--wid=${wid}`);
  if (passthrough) args.push("--audio-spdif=ac3,eac3,dts,dts-hd,truehd");
  return args;
}

/** CSS pixels of the video stage → physical pixels for a Win32 child. */
function clientPixels(rect, scaleFactor) {
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return {
    x: Math.round(Number(rect.x) * scale),
    y: Math.round(Number(rect.y) * scale),
    width: Math.max(0, Math.round(Number(rect.width) * scale)),
    height: Math.max(0, Math.round(Number(rect.height) * scale)),
  };
}

module.exports = { encodeCommand, consumeMessages, trackId, mpvArgs, clientPixels };
