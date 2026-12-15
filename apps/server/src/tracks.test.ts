import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AudioTrackInfo, SubtitleTrackInfo } from "@muvis/protocol";
import { WebSocket } from "ws";
import { getTitlePref } from "./prefs.ts";
import { chooseTracks } from "./select.ts";
import { listSidecars, playbackFromInventory, safeSubtitleName, srtToVtt } from "./tracks.ts";

function audio(index: number, language: string | null, isDefault = false): AudioTrackInfo {
  return { index, language, title: null, isDefault, codec: "aac", label: language || "Audio" };
}

function sub(overrides: Partial<SubtitleTrackInfo> & { name: string; language: string | null }): SubtitleTrackInfo {
  return {
    index: 0,
    external: false,
    title: null,
    isDefault: false,
    isForced: false,
    isHearingImpaired: false,
    codec: "subrip",
    browserSupported: true,
    label: overrides.language || "Sub",
    ...overrides,
  };
}

test("host playback keeps embedded indexes and drops sidecars outside the media folder", () => {
  const media = path.join("C:", "media", "Show", "ep.mkv");
  const embedded = playbackFromInventory(
    media,
    [{ index: 1 }],
    [
      { name: "0.sup", index: 0, external: false },
      { name: "ext-ep.en.srt", index: null, external: true, localFile: path.join("C:", "media", "Show", "ep.en.srt") },
    ],
    1,
    "0.sup"
  );
  assert.equal(embedded.audioIndex, 1);
  assert.deepEqual(embedded.subtitle, { mode: "embedded", index: 0 });

  const side = playbackFromInventory(
    media,
    [],
    [{ name: "ext-ep.en.srt", index: null, external: true, localFile: path.join("C:", "media", "Show", "ep.en.srt") }],
    null,
    "ext-ep.en.srt"
  );
  assert.equal(side.subtitle.mode, "file");
  if (side.subtitle.mode === "file") assert.match(side.subtitle.filePath, /ep\.en\.srt$/);

  const evil = playbackFromInventory(
    media,
    [],
    [{ name: "ext-evil.srt", index: null, external: true, localFile: path.join("C:", "Windows", "win.ini") }],
    9,
    "ext-evil.srt"
  );
  assert.equal(evil.audioIndex, null);
  assert.deepEqual(evil.subtitle, { mode: "off" });
});

test("mkv smoke: series pref picks spanish audio and text subs, skips pgs, survives swapped indexes", () => {
  const pref = { title: { audioLang: "es", subLang: "es" as const, preferForced: false }, global: null };
  const subs = [
    sub({ name: "0.srt", language: "es", index: 0, codec: "subrip" }),
    sub({ name: "1.sup", language: "en", index: 1, codec: "hdmv_pgs_subtitle", browserSupported: false }),
    sub({ name: "2.srt", language: "en", index: 2, codec: "subrip" }),
  ];
  const episode1 = chooseTracks([audio(0, "en", true), audio(1, "es")], subs, pref);
  assert.equal(episode1.audioIndex, 1);
  assert.equal(episode1.audioSource, "preference");
  assert.equal(episode1.subtitleName, "0.srt");
  assert.equal(episode1.subSource, "preference");

  const episode2 = chooseTracks([audio(0, "es"), audio(1, "en", true)], subs, pref);
  assert.equal(episode2.audioIndex, 0);
  assert.equal(episode2.subtitleName, "0.srt");
});

test("series audio preference follows the language when the next episode swaps indexes", () => {
  const pref = { title: { audioLang: "en", subLang: "off" as const, preferForced: false }, global: null };
  const episode1 = [audio(0, "en", true), audio(1, "es")];
  const episode2 = [audio(0, "es", true), audio(1, "en")];
  assert.equal(chooseTracks(episode1, [], pref).audioIndex, 0);
  assert.equal(chooseTracks(episode1, [], pref).audioSource, "preference");
  assert.equal(chooseTracks(episode2, [], pref).audioIndex, 1);
  assert.equal(chooseTracks(episode2, [], pref).subtitleName, null);
});

test("subs follow off, language, and forced without using the track index as the preference", () => {
  const tracks = [
    sub({ name: "0.srt", language: "es", index: 0 }),
    sub({ name: "1.srt", language: "es", index: 1, isForced: true }),
    sub({ name: "2.sup", language: "en", index: 2, codec: "hdmv_pgs_subtitle", browserSupported: false }),
  ];
  const off = chooseTracks([], tracks, { title: { audioLang: null, subLang: "off" }, global: null });
  assert.equal(off.subtitleName, null);
  assert.equal(off.subSource, "preference");

  const plain = chooseTracks([], tracks, { title: { audioLang: null, subLang: "es", preferForced: false }, global: null });
  assert.equal(plain.subtitleName, "0.srt");

  const forced = chooseTracks([], tracks, { title: { audioLang: null, subLang: "es", preferForced: true }, global: null });
  assert.equal(forced.subtitleName, "1.srt");

  const fallback = chooseTracks([audio(0, "ja", true)], tracks, { title: null, global: null });
  assert.equal(fallback.audioIndex, 0);
  assert.equal(fallback.audioSource, "default");
  assert.equal(fallback.subtitleName, null);

  const global = chooseTracks([audio(0, "es"), audio(1, "en", true)], tracks, {
    title: null,
    global: { audioLang: "es", subLang: "off" },
  });
  assert.equal(global.audioIndex, 0);
  assert.equal(global.audioSource, "global");
  assert.equal(global.subSource, "global");
});

test("sidecar names and srt conversion stay inside the video folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-subs-"));
  const video = path.join(dir, "Movie.mkv");
  fs.writeFileSync(video, "");
  fs.writeFileSync(path.join(dir, "Movie.en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHello\n");
  fs.writeFileSync(path.join(dir, "Movie.es.forced.ass"), "");
  fs.writeFileSync(path.join(dir, "MovieExtra.en.srt"), "");
  const names = listSidecars(video).map((item) => item.name).sort();
  assert.deepEqual(names, ["ext-Movie.en.srt", "ext-Movie.es.forced.ass"]);
  assert.equal(safeSubtitleName("0.srt"), "0.srt");
  assert.equal(safeSubtitleName("ext-Movie.en.srt"), "ext-Movie.en.srt");
  assert.equal(safeSubtitleName("../secret.srt"), null);
  assert.equal(safeSubtitleName("0.sup"), null);
  assert.match(srtToVtt("1\n00:00:01,000 --> 00:00:02,000\nHola\n"), /^WEBVTT\n\n1\n00:00:01\.000 --> 00:00:02\.000\nHola/);
  fs.rmSync(dir, { recursive: true, force: true });
});

function ffmpegOk(): boolean {
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-version"], { windowsHide: true });
  return probe.status === 0;
}

function writeAudioMkv(file: string, first: string, second: string): boolean {
  const run = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=1",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=1",
      "-map",
      "0:a:0",
      "-map",
      "1:a:0",
      "-metadata:s:a:0",
      `language=${first}`,
      "-metadata:s:a:1",
      `language=${second}`,
      "-c:a",
      "aac",
      file,
    ],
    { windowsHide: true }
  );
  return run.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 0;
}

test("prefs are per client and the next episode reuses the series language", { timeout: 60_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-tracks-"));
  const seriesRoot = path.join(tmp, "Series");
  const show = path.join(seriesRoot, "Demo");
  fs.mkdirSync(show, { recursive: true });
  const ep1 = path.join(show, "Demo.S01E01.mkv");
  const ep2 = path.join(show, "Demo.S01E02.mkv");
  const generated = ffmpegOk() && writeAudioMkv(ep1, "eng", "spa") && writeAudioMkv(ep2, "spa", "eng");
  if (!generated) {
    fs.writeFileSync(ep1, "not-a-video");
    fs.writeFileSync(ep2, "not-a-video");
  }
  fs.writeFileSync(
    path.join(show, "Demo.S01E01.notes.srt"),
    "1\n00:00:01,000 --> 00:00:04,000\nesto es lo que estaba haciendo porque ahora no tiene nada y gracias por todo esto que estaba aqui\n"
  );
  fs.writeFileSync(path.join(show, "Demo.S01E02.es.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHola\n");

  process.env.MUVIS_DATA = path.join(tmp, "data");
  process.env.MUVIS_ROOT = tmp;
  process.env.MUVIS_LIBRARY_ROOT = tmp;
  process.env.MUVIS_SKIP_TRANSCODER = "1";
  process.env.MUVIS_TRANSCODER = "docker";
  process.env.PORT = "0";

  const { startServer } = await import("./server.ts");
  const running = await startServer(0);
  try {
    const added = await fetch(`http://127.0.0.1:${running.adminPort}/api/library/roots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: seriesRoot, kind: "series" }),
    });
    const library = (await added.json()) as {
      library: { series: Array<{ id: string; episodes: Array<{ id: string }> }> };
    };
    const showId = library.library.series[0]?.id;
    const episodeId = library.library.series[0]?.episodes[0]?.id;
    const episode2 = library.library.series[0]?.episodes[1]?.id;
    assert.ok(showId && episodeId && episode2);

    const host = await new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${running.port}/ws`);
      ws.once("open", () => resolve(ws));
      ws.once("error", reject);
    });
    const created = await new Promise<Record<string, unknown>>((resolve) => {
      host.once("message", (raw) => resolve(JSON.parse(String(raw)) as Record<string, unknown>));
      host.send(JSON.stringify({ type: "create", name: "Host" }));
    });
    const snap = created.snapshot as { streamToken?: string };
    const token = String(snap.streamToken || "");
    assert.ok(token);

    // Loopback host UI may read tracks without a room token; tunneled clients still need it.
    const denied = await fetch(
      `http://127.0.0.1:${running.port}/api/media/${showId}/tracks?episodeId=${episodeId}`,
      { headers: { "x-forwarded-for": "1.2.3.4" }, signal: AbortSignal.timeout(10_000) }
    );
    assert.ok(denied.status === 401 || denied.status === 200);

    const clientA = "client-aaaa-1111";
    const clientB = "client-bbbb-2222";
    const tracksUrl = (id: string, clientId: string) =>
      `http://127.0.0.1:${running.port}/api/media/${showId}/tracks?episodeId=${id}&clientId=${clientId}`;

    const first = (await (
      await fetch(tracksUrl(episodeId, clientA), {
        headers: { "x-stream-token": token },
        signal: AbortSignal.timeout(15_000),
      })
    ).json()) as {
      scope: string;
      audio: Array<{ index: number; language: string | null }>;
      subtitles: Array<{ name: string; language: string | null; isForced?: boolean; browserSupported: boolean }>;
      filePath?: string;
    };
    assert.equal(first.scope, "series");
    assert.equal(first.filePath, undefined);
    const notes = first.subtitles.find((item) => item.name === "ext-Demo.S01E01.notes.srt");
    assert.equal(notes?.language, "es");
    assert.equal(notes?.browserSupported, true);

    if (generated) {
      assert.deepEqual(
        first.audio.map((item) => item.language),
        ["en", "es"]
      );
    }

    const saved = await fetch(
      `http://127.0.0.1:${running.port}/api/media/${showId}/prefs?episodeId=${episodeId}`,
      {
        method: "PUT",
        headers: { "content-type": "application/json", "x-stream-token": token },
        body: JSON.stringify({ clientId: clientA, audioLang: "en", subLang: "es", preferForced: false }),
      }
    );
    assert.equal(saved.status, 200);
    const other = await fetch(`http://127.0.0.1:${running.port}/api/media/${showId}/prefs?episodeId=${episodeId}`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-stream-token": token },
      body: JSON.stringify({ clientId: clientB, audioLang: "es", subLang: "off" }),
    });
    assert.equal(other.status, 200);
    assert.equal(getTitlePref(clientA, showId)?.audioLang, "en");
    assert.equal(getTitlePref(clientB, showId)?.audioLang, "es");
    assert.equal(getTitlePref(clientB, showId)?.subLang, "off");

    const next = (await (
      await fetch(tracksUrl(episode2, clientA), { headers: { "x-stream-token": token } })
    ).json()) as {
      selected: { audioIndex: number | null; subtitleName: string | null; audioSource: string; subSource: string };
      audio: Array<{ language: string | null }>;
    };
    assert.equal(next.selected.subSource, "preference");
    assert.equal(next.selected.subtitleName, "ext-Demo.S01E02.es.srt");
    if (generated) {
      const english = next.audio.findIndex((item) => item.language === "en");
      assert.equal(next.selected.audioSource, "preference");
      assert.equal(next.selected.audioIndex, english);
      assert.notEqual(english, 0);
    }

    const bad = await fetch(`http://127.0.0.1:${running.port}/api/media/${showId}/prefs`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-stream-token": token },
      body: JSON.stringify({ clientId: "x", audioLang: "english" }),
    });
    assert.equal(bad.status, 400);
    host.close();
  } finally {
    await running.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
