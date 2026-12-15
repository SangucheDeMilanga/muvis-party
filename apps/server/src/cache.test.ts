import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cacheMaxAgeMs, sweepTranscodeCache } from "./cache.ts";

test("sweep removes stale segments and keeps a live one", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-cache-"));
  const staleDir = path.join(root, "kyoo_cache", "old");
  const liveDir = path.join(root, "kyoo_cache", "live");
  fs.mkdirSync(staleDir, { recursive: true });
  fs.mkdirSync(liveDir, { recursive: true });
  const stale = path.join(staleDir, "segment-1.mp4");
  const live = path.join(liveDir, "segment-2.mp4");
  fs.writeFileSync(stale, "old");
  fs.writeFileSync(live, "new");
  const past = new Date(Date.now() - 7 * 60 * 60 * 1000);
  fs.utimesSync(stale, past, past);

  const removed = sweepTranscodeCache(root, 6 * 60 * 60 * 1000);
  assert.equal(removed >= 2, true);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(staleDir), false);
  assert.equal(fs.existsSync(live), true);
  assert.equal(sweepTranscodeCache(root, 0), 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test("cache age defaults to 6 hours and zero disables it", () => {
  assert.equal(cacheMaxAgeMs({}), 6 * 60 * 60 * 1000);
  assert.equal(cacheMaxAgeMs({ MUVIS_CACHE_MAX_AGE_HOURS: "0" }), 0);
  assert.equal(cacheMaxAgeMs({ MUVIS_CACHE_MAX_AGE_HOURS: "2" }), 2 * 60 * 60 * 1000);
});
