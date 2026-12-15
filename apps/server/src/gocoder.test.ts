import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import {
  cacheRoot,
  dockerDesktopCandidates,
  encodeGocoderPath,
  hlsKey,
  hlsStreamPath,
  parseHlsKey,
  toGocoderPath,
} from "./gocoder.ts";

const root = path.join("C:", "Videos", "Library");

test("maps a library file to the container path", () => {
  const prev = process.env.MUVIS_TRANSCODER;
  process.env.MUVIS_TRANSCODER = "docker";
  try {
    const file = path.join(root, "Peliculas", "Foo.mkv");
    assert.equal(toGocoderPath(file, root), "/video/Peliculas/Foo.mkv");
  } finally {
    if (prev === undefined) delete process.env.MUVIS_TRANSCODER;
    else process.env.MUVIS_TRANSCODER = prev;
  }
});

test("native backend uses absolute paths", () => {
  const prev = process.env.MUVIS_TRANSCODER;
  process.env.MUVIS_TRANSCODER = "native";
  try {
    const file = path.join(root, "Peliculas", "Foo.mkv");
    assert.equal(toGocoderPath(file, root), path.resolve(file));
  } finally {
    if (prev === undefined) delete process.env.MUVIS_TRANSCODER;
    else process.env.MUVIS_TRANSCODER = prev;
  }
});

test("rejects a file outside the mounted library", () => {
  assert.equal(toGocoderPath("D:\\otras\\a.mkv", root), null);
  assert.equal(toGocoderPath(root, root), null);
});

test("hls key roundtrips item and episode without padding", () => {
  const key = hlsKey("movie 1", "ep/2");
  assert.equal(key.includes("="), false);
  assert.equal(parseHlsKey(key)?.itemId, "movie 1");
  assert.equal(parseHlsKey(key)?.episodeId, "ep/2");
  assert.equal(parseHlsKey("nope"), null);
  assert.match(hlsStreamPath("movie-1"), /^\/api\/hls\/[^/]+\/master\.m3u8$/);
});

test("cache root follows MUVIS_CACHE_ROOT", () => {
  const prev = process.env.MUVIS_CACHE_ROOT;
  process.env.MUVIS_CACHE_ROOT = path.join("C:", "tmp", "muvis-cache");
  try {
    assert.equal(cacheRoot(), path.resolve(process.env.MUVIS_CACHE_ROOT));
  } finally {
    if (prev === undefined) delete process.env.MUVIS_CACHE_ROOT;
    else process.env.MUVIS_CACHE_ROOT = prev;
  }
});

test("gocoder path is raw base64url", () => {
  const encoded = encodeGocoderPath("/video/Peliculas/Foo.mkv");
  assert.equal(encoded.includes("="), false);
  assert.equal(Buffer.from(encoded, "base64url").toString("utf8"), "/video/Peliculas/Foo.mkv");
});

test("docker desktop candidates only on Windows", () => {
  assert.deepEqual(dockerDesktopCandidates("linux", {}), []);
  const win = dockerDesktopCandidates("win32", {
    ProgramFiles: "C:\\Program Files",
    "ProgramFiles(x86)": "C:\\Program Files (x86)",
    LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local",
  });
  assert.ok(win.some((p) => p.includes("Docker Desktop.exe")));
  assert.ok(win.some((p) => p.startsWith("C:\\Program Files\\Docker")));
  assert.ok(win.some((p) => p.includes("Programs\\DockerDesktop\\Docker Desktop.exe")));
});
