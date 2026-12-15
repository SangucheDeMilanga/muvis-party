import assert from "node:assert/strict";
import test from "node:test";
import {
  PLAY_AT_LEAD_MS,
  computePlaybackRate,
  estimateTargetTime,
  isStaleSeq,
  updateClockOffset,
} from "./index.ts";

test("paused playback stays on the stamped time", () => {
  assert.equal(estimateTargetTime(12.5, false, Date.now() - 5000, 0), 12.5);
});

test("playAt in the future holds the start time", () => {
  const playAt = Date.now() + PLAY_AT_LEAD_MS;
  assert.equal(estimateTargetTime(3, true, Date.now(), 0, playAt), 3);
});

test("after playAt, target advances with the server clock", () => {
  const playAt = Date.now() - 2000;
  const target = estimateTargetTime(10, true, playAt, 0, playAt);
  assert.ok(target > 11.5 && target < 12.5);
});

test("soft drift nudges rate, hard drift stays at 1", () => {
  assert.equal(computePlaybackRate(0.08, true), 1.04);
  assert.equal(computePlaybackRate(-0.08, true), 0.96);
  assert.equal(computePlaybackRate(0.5, true), 1);
  assert.equal(computePlaybackRate(0.08, false), 1);
});

test("stale seq is dropped", () => {
  assert.equal(isStaleSeq(3, 4), true);
  assert.equal(isStaleSeq(4, 4), false);
  assert.equal(isStaleSeq(undefined, 4), false);
});

test("clock offset blends samples", () => {
  const first = updateClockOffset(1000, 1100, 1200, 0);
  assert.equal(first, 0);
  const next = updateClockOffset(2000, 2300, 2200, 40);
  assert.equal(next, 40 * 0.7 + 200 * 0.3);
});

test("playing without a clock stamp holds the time", () => {
  assert.equal(estimateTargetTime(8, true, undefined, 0), 8);
});

test("rate nudge stops at the soft and hard edges", () => {
  assert.equal(computePlaybackRate(0.04, true), 1);
  assert.equal(computePlaybackRate(0.12, true), 1);
  assert.equal(computePlaybackRate(0.041, true), 1.04);
});

test("a broken clock sample keeps the previous offset", () => {
  assert.equal(updateClockOffset(Number.NaN, 1, 2, 15), 15);
});
