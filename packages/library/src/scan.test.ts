import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { indexRoot, kindFromPath, parseDefaultRoots, parseEpisode } from "./scan.ts";
import {
  addRoot,
  getLibrary,
  getThumbsDir,
  initLibrary,
  rescan,
  posterFile,
  resolvePlayable,
  seedDefaultRoots,
  setAllowlistParents,
} from "./store.ts";

test("parseEpisode reads SxxExx, NxNN and leading episode numbers", () => {
  assert.deepEqual(parseEpisode("Breaking Bad S02E07.mkv"), { season: 2, episode: 7 });
  assert.deepEqual(parseEpisode("Show 1x02.mkv"), { season: 1, episode: 2 });
  assert.deepEqual(parseEpisode("01 Piloto.mkv"), { season: 0, episode: 1 });
  assert.deepEqual(parseEpisode("12 Historia Basica.mkv"), { season: 0, episode: 12 });
  assert.equal(parseEpisode("Primetime.mp4"), null);
});

test("default roots: Peliculas is movies, Series is series", () => {
  const roots = parseDefaultRoots(
    "D:\\Media\\Peliculas\nD:\\Media\\Series\n"
  );
  assert.equal(roots[0].kind, "movies");
  assert.equal(roots[1].kind, "series");
  assert.equal(kindFromPath("D:\\Peliculas"), "movies");
  assert.equal(kindFromPath("D:\\Series"), "series");
});

test("index keeps movies flat and groups series by folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-lib-"));
  const movies = path.join(dir, "Peliculas");
  const series = path.join(dir, "Series", "Breaking Bad");
  fs.mkdirSync(path.join(movies, "Dune (2021)"), { recursive: true });
  fs.mkdirSync(series, { recursive: true });
  fs.writeFileSync(path.join(movies, "Primetime.mp4"), "x");
  fs.writeFileSync(path.join(movies, "Primetime.jpg"), "img");
  fs.writeFileSync(path.join(movies, "poster.jpg"), "root-poster");
  fs.writeFileSync(path.join(movies, "Loose.mp4"), "x");
  fs.writeFileSync(path.join(movies, "Dune (2021)", "Dune.mkv"), "x");
  fs.writeFileSync(path.join(movies, "Dune (2021)", "poster.jpg"), "img");
  fs.writeFileSync(path.join(series, "Breaking Bad S02E07.mkv"), "x");
  fs.writeFileSync(path.join(series, "Breaking Bad S02E08.mkv"), "x");
  fs.writeFileSync(path.join(series, "folder.jpg"), "img");

  const movieIndex = await indexRoot({ path: movies, kind: "movies" });
  assert.deepEqual(
    movieIndex.movies.map((item) => item.title).sort(),
    ["Dune", "Loose", "Primetime"]
  );
  assert.equal(movieIndex.movies.find((item) => item.title === "Dune")?.year, 2021);
  assert.match(movieIndex.movies.find((item) => item.title === "Dune")?.posterPath || "", /poster\.jpg$/);
  assert.match(movieIndex.movies.find((item) => item.title === "Primetime")?.posterPath || "", /Primetime\.jpg$/);
  assert.equal(movieIndex.movies.find((item) => item.title === "Loose")?.posterPath, undefined);
  assert.equal(movieIndex.series.length, 0);

  const seriesIndex = await indexRoot({ path: path.join(dir, "Series"), kind: "series" });
  assert.equal(seriesIndex.series.length, 1);
  assert.equal(seriesIndex.series[0].title, "Breaking Bad");
  assert.match(seriesIndex.series[0].posterPath || "", /folder\.jpg$/);
  assert.deepEqual(
    seriesIndex.series[0].episodes.map((ep) => [ep.season, ep.episode]),
    [
      [2, 7],
      [2, 8],
    ]
  );

  const data = path.join(dir, "data");
  initLibrary(data);
  const seeded = seedDefaultRoots(`${movies}\n${path.join(dir, "Series")}\n`);
  assert.equal(seeded.length, 2);
  const counts = await rescan();
  assert.equal(counts.movies, 3);
  assert.equal(counts.episodes, 2);
  const pub = getLibrary();
  assert.equal("filePath" in pub.movies[0], false);
  assert.equal("posterPath" in pub.movies[0], false);
  assert.equal(pub.movies.find((item) => item.title === "Dune")?.hasPoster, true);
  assert.equal(pub.movies.find((item) => item.title === "Loose")?.hasPoster, false);
  assert.equal(pub.series[0]?.hasPoster, true);
  assert.match(posterFile(pub.movies.find((item) => item.title === "Dune")?.id || "") || "", /poster\.jpg$/);
  assert.equal(posterFile("nope"), null);
  const show = pub.series[0];
  const playable = resolvePlayable(show.id, show.episodes[0].id);
  assert.ok(playable);
  assert.match(playable.filePath, /S02E07/);
  assert.match(playable.title, /S02E07/);
});

test("index reassigns stray episodes that match a sibling show name", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-stray-"));
  const seriesRoot = path.join(dir, "Series");
  const bb = path.join(seriesRoot, "Breaking Bad");
  const community = path.join(seriesRoot, "Community");
  fs.mkdirSync(bb, { recursive: true });
  fs.mkdirSync(community, { recursive: true });
  fs.writeFileSync(path.join(bb, "Breaking Bad S02E07.mkv"), "x");
  fs.writeFileSync(path.join(community, "01 Piloto.mkv"), "x");
  fs.writeFileSync(path.join(community, "Breaking Bad S03E10.mkv"), "x");

  const indexed = await indexRoot({ path: seriesRoot, kind: "series" });
  const byTitle = Object.fromEntries(indexed.series.map((show) => [show.title, show]));
  assert.equal(byTitle["Breaking Bad"]?.episodes.length, 2);
  assert.equal(byTitle.Community?.episodes.length, 1);
  assert.ok(byTitle["Breaking Bad"]?.episodes.some((ep) => ep.title.includes("S03E10")));
  assert.equal(byTitle.Community?.episodes[0]?.title, "01 Piloto");
});

test("posterFile serves TMDB thumbs under the library data dir", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-thumbs-"));
  const seriesRoot = path.join(base, "Series", "Community");
  fs.mkdirSync(seriesRoot, { recursive: true });
  fs.writeFileSync(path.join(seriesRoot, "01 Piloto.mkv"), "x");
  initLibrary(path.join(base, "data"));
  setAllowlistParents([base]);
  // Index once without network enrichment.
  const prevKey = process.env.MUVIS_TMDB_API_KEY;
  delete process.env.MUVIS_TMDB_API_KEY;
  delete process.env.TMDB_API_KEY;
  return addRoot(path.join(base, "Series"), "series").then(async () => {
    const pub = getLibrary();
    const show = pub.series[0];
    assert.ok(show);
    const thumb = path.join(getThumbsDir(), `${show.id}.jpg`);
    fs.writeFileSync(thumb, "fake-jpg");
    const dbPath = path.join(base, "data", "library.json");
    const db = JSON.parse(fs.readFileSync(dbPath, "utf8")) as {
      series: Array<{ id: string; posterPath?: string }>;
    };
    db.series[0].posterPath = thumb;
    fs.writeFileSync(dbPath, JSON.stringify(db));
    assert.equal(posterFile(show.id), path.resolve(thumb));
    if (prevKey !== undefined) process.env.MUVIS_TMDB_API_KEY = prevKey;
    setAllowlistParents([]);
  });
});

test("addRoot rejects folders outside the allowlist parent", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-allow-"));
  const inside = path.join(base, "Series y Pelis", "Peliculas");
  const outside = path.join(base, "other");
  fs.mkdirSync(inside, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(inside, "Ok.mp4"), "x");
  initLibrary(path.join(base, "data"));
  setAllowlistParents([path.join(base, "Series y Pelis")]);
  const ok = await addRoot(inside, "movies");
  assert.equal("ok" in ok, true);
  const blocked = await addRoot(outside, "movies");
  assert.equal("error" in blocked, true);
  setAllowlistParents([]);
});
