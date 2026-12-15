"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { clientPixels, consumeMessages, encodeCommand, mpvArgs, trackId } = require("./mpv-proto.cjs");

test("trackId follows ffmpeg order inside each type", () => {
  const list = [
    { id: 1, type: "video", "ff-index": 0 },
    { id: 2, type: "audio", "ff-index": 2 },
    { id: 3, type: "audio", "ff-index": 1 },
    { id: 4, type: "sub", "ff-index": 4 },
    { id: 5, type: "sub", "ff-index": 3 },
  ];
  assert.equal(trackId(list, "audio", 0), 3);
  assert.equal(trackId(list, "audio", 1), 2);
  assert.equal(trackId(list, "sub", 1), 4);
  assert.equal(trackId(list, "sub", null), null);
  assert.equal(trackId(null, "audio", 0), null);
});

test("ipc buffer keeps a partial line", () => {
  const { rest, messages } = consumeMessages('{"event":"file-loaded"}\n{"request_id":1,"error":"success","data":1}\npartial');
  assert.equal(messages.length, 2);
  assert.equal(rest, "partial");
  assert.equal(messages[0].event, "file-loaded");
  assert.equal(messages[1].data, 1);
});

test("mpv args enable hwdec and embed only when there is a window id", () => {
  const embedded = mpvArgs({ pipeName: "\\\\.\\pipe\\muvis", wid: "123", passthrough: true });
  assert.ok(embedded.includes("--hwdec=auto-safe"));
  assert.ok(embedded.includes("--wid=123"));
  assert.ok(embedded.includes("--audio-spdif=ac3,eac3,dts,dts-hd,truehd"));
  const plain = mpvArgs({ pipeName: "p", wid: "", passthrough: false });
  assert.equal(plain.some((arg) => arg.startsWith("--wid=")), false);
  assert.equal(plain.some((arg) => arg.startsWith("--audio-spdif=")), false);
});

test("client pixels scale the stage", () => {
  assert.deepEqual(clientPixels({ x: 10, y: 20, width: 100, height: 50 }, 1.5), {
    x: 15,
    y: 30,
    width: 150,
    height: 75,
  });
  assert.deepEqual(clientPixels({ x: 1, y: 1, width: 2, height: 2 }, 0).width, 2);
});

test("encodeCommand is a single json line", () => {
  const line = encodeCommand(["set_property", "sid", "no"], 4);
  assert.equal(line.endsWith("\n"), true);
  assert.equal(line.includes("\n", 0) && line.indexOf("\n") === line.length - 1, true);
  const msg = JSON.parse(line);
  assert.equal(msg.request_id, 4);
  assert.deepEqual(msg.command, ["set_property", "sid", "no"]);
});
