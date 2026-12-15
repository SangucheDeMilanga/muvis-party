import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-party-"));
process.env.MUVIS_DATA = path.join(tmp, "data");
process.env.MUVIS_ROOT = tmp;
process.env.MUVIS_LIBRARY_ROOT = tmp;
process.env.MUVIS_SKIP_TRANSCODER = "1";
process.env.PORT = "0";

type Msg = Record<string, unknown> & { type: string };

function connect(port: number): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function nextMessage(ws: WebSocket, pred: (msg: Msg) => boolean, timeoutMs = 4000): Promise<Msg> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timeout esperando mensaje"));
    }, timeoutMs);
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as Msg;
      if (!pred(msg)) return;
      cleanup();
      resolve(msg);
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off("message", onMessage);
    };
    ws.on("message", onMessage);
  });
}

test("two clients sync play and pause on a local file", async () => {
  const movies = path.join(tmp, "Peliculas");
  fs.mkdirSync(movies, { recursive: true });
  fs.writeFileSync(path.join(movies, "Primetime.mp4"), "hello-range");

  const { startServer } = await import("./server.ts");
  const running = await startServer(0);
  const host = await connect(running.port);
  const viewer = await connect(running.port);

  try {
    const createdPromise = nextMessage(host, (msg) => msg.type === "created");
    host.send(JSON.stringify({ type: "create", name: "Host" }));
    const created = await createdPromise;
    const pin = String(created.pin);
    const snap0 = created.snapshot as { streamToken?: string };
    const streamToken = String(snap0.streamToken || "");
    assert.ok(streamToken.length >= 16);

    const joinedPromise = nextMessage(viewer, (msg) => msg.type === "joined");
    viewer.send(JSON.stringify({ type: "join", pin, name: "Viewer" }));
    const joined = await joinedPromise;
    assert.equal(joined.isHost, false);

    const publicLibrary = await fetch(`http://127.0.0.1:${running.port}/api/library`);
    assert.equal(publicLibrary.status, 404);
    const publicShare = await fetch(`http://127.0.0.1:${running.port}/api/share`);
    assert.equal(publicShare.status, 404);

    const evil = await fetch(`http://127.0.0.1:${running.adminPort}/api/library`, {
      headers: { origin: "https://evil.example" },
    });
    assert.equal(evil.status, 200);
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
    const hostPage = await fetch(`http://127.0.0.1:${running.adminPort}/api/share`, {
      headers: { origin: "http://127.0.0.1:8787" },
    });
    assert.equal(hostPage.headers.get("access-control-allow-origin"), "http://127.0.0.1:8787");

    const lan = Object.values(os.networkInterfaces())
      .flat()
      .find((net) => net && net.family === "IPv4" && !net.internal)?.address;
    if (lan) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 800);
      let reached = false;
      try {
        await fetch(`http://${lan}:${running.adminPort}/api/share`, { signal: ac.signal });
        reached = true;
      } catch {
        reached = false;
      } finally {
        clearTimeout(timer);
      }
      assert.equal(reached, false);
    }

    const health = (await (await fetch(`http://127.0.0.1:${running.port}/api/health`)).json()) as {
      libraryRoot?: string;
      urls?: string[];
    };
    assert.equal(health.libraryRoot, undefined);
    assert.ok((health.urls || []).length > 0);

    const tunneled = (await (
      await fetch(`http://127.0.0.1:${running.port}/api/health`, {
        headers: { "cf-connecting-ip": "203.0.113.8" },
      })
    ).json()) as { urls?: string[]; libraryRoot?: string };
    assert.deepEqual(tunneled.urls, []);
    assert.equal(tunneled.libraryRoot, undefined);

    const added = await fetch(`http://127.0.0.1:${running.adminPort}/api/library/roots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: movies, kind: "movies" }),
    });
    const library = (await added.json()) as {
      library: { movies: Array<{ id: string; title: string; filePath?: string }> };
    };
    assert.equal(library.library.movies[0]?.title, "Primetime");
    assert.equal(library.library.movies[0]?.filePath, undefined);
    const itemId = library.library.movies[0].id;

    const roomOnViewer = nextMessage(
      viewer,
      (msg) => msg.type === "room" && (msg.snapshot as { local?: { title?: string } })?.local?.title === "Primetime"
    );
    host.send(JSON.stringify({ type: "set_local", itemId }));
    const selected = await roomOnViewer;
    const snap = selected.snapshot as { local: { directPlay: boolean; streamPath: string; title: string } };
    assert.equal(snap.local.directPlay, false);
    assert.match(snap.local.streamPath, /^\/api\/hls\/[^/]+\/master\.m3u8$/);

    // Host UI on loopback may stream without a room token; Share/tunnel peers still need one.
    const hlsNoAuth = await fetch(`http://127.0.0.1:${running.port}${snap.local.streamPath}`, {
      headers: { "x-forwarded-for": "203.0.113.10" },
    });
    assert.equal(hlsNoAuth.status, 401);

    const hls = await fetch(
      `http://127.0.0.1:${running.port}${snap.local.streamPath}?token=${encodeURIComponent(streamToken)}`
    );
    // Under the test library root the path is valid; without Docker we get 503 (or 400 if mis-mounted).
    assert.notEqual(hls.status, 401);
    assert.ok([200, 400, 502, 503].includes(hls.status));

    const played = nextMessage(viewer, (msg) => msg.type === "local_state" && msg.playing === true);
    host.send(JSON.stringify({ type: "local_state", playing: true, time: 12 }));
    const playMsg = await played;
    assert.equal(playMsg.time, 12);
    assert.equal(typeof playMsg.seq, "number");
    assert.equal(typeof playMsg.playAt, "number");

    const beat = nextMessage(viewer, (msg) => msg.type === "local_state" && msg.time === 12.4);
    host.send(JSON.stringify({ type: "local_state", playing: true, time: 12.4 }));
    const beatMsg = await beat;
    assert.equal(beatMsg.playAt, undefined);
    assert.equal(beatMsg.playing, true);

    const paused = nextMessage(viewer, (msg) => msg.type === "local_state" && msg.playing === false);
    host.send(JSON.stringify({ type: "local_state", playing: false, time: 14 }));
    const pauseMsg = await paused;
    assert.equal(pauseMsg.time, 14);

    const buffered = nextMessage(
      host,
      (msg) => msg.type === "local_state" && msg.from === "room" && msg.playing === false
    );
    viewer.send(JSON.stringify({ type: "buffering", buffering: true }));
    const barrier = await buffered;
    assert.equal(barrier.from, "room");

    const denied = await fetch(`http://127.0.0.1:${running.port}/api/media/${itemId}/direct`, {
      headers: { range: "bytes=0-4", "x-forwarded-for": "203.0.113.10" },
    });
    assert.equal(denied.status, 401);

    const range = await fetch(`http://127.0.0.1:${running.port}/api/media/${itemId}/direct?token=${encodeURIComponent(streamToken)}`, {
      headers: { range: "bytes=0-4" },
    });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("accept-ranges"), "bytes");
    assert.equal(await range.text(), "hello");

    const sibling = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-outside-"));
    const blocked = await fetch(`http://127.0.0.1:${running.adminPort}/api/library/roots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: sibling, kind: "movies" }),
    });
    assert.equal(blocked.status, 400);
    fs.rmSync(sibling, { recursive: true, force: true });

    const existsOk = await fetch(`http://127.0.0.1:${running.port}/api/rooms/${pin}`);
    assert.equal(existsOk.status, 200);
    assert.equal(((await existsOk.json()) as { exists: boolean }).exists, true);
  } finally {
    host.close();
    viewer.close();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await running.close();
  }
});

test("share pin mode flips to 6 digits while share flag is on", async () => {
  const { setPublicPinMode, createRoom, resetRoomsForTests, currentPinDigits } = await import("./rooms.ts");
  resetRoomsForTests();
  assert.equal(currentPinDigits(), 4);
  setPublicPinMode(true);
  assert.equal(currentPinDigits(), 6);
  const { room } = createRoom("Host");
  assert.equal(room.pin.length, 6);
  setPublicPinMode(false);
  resetRoomsForTests();
});
