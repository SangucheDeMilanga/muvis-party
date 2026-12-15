import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadHwMemory, resolveHwAccel, saveHwMemory } from "./hwaccel.ts";

const now = 1_700_000_000_000;

test("auto prefers nvidia, then vaapi, else cpu", () => {
  assert.equal(resolveHwAccel({ env: "auto", nvidia: true, dri: true, now }), "nvidia");
  assert.equal(resolveHwAccel({ env: "auto", nvidia: false, dri: true, now }), "vaapi");
  assert.equal(resolveHwAccel({ env: "", nvidia: false, dri: false, now }), "disabled");
  assert.equal(resolveHwAccel({ env: "cpu", nvidia: true, dri: true, now }), "disabled");
  assert.equal(resolveHwAccel({ env: "qsv", nvidia: false, dri: false, now }), "qsv");
});

test("a failed nvidia probe stays on cpu until the cooldown ends", () => {
  const memory = { mode: "nvidia" as const, ok: false, at: now - 60_000 };
  assert.equal(resolveHwAccel({ env: "auto", nvidia: true, dri: false, memory, now }), "disabled");
  assert.equal(
    resolveHwAccel({ env: "auto", nvidia: true, dri: false, memory, now: now + 13 * 60 * 60 * 1000 }),
    "nvidia"
  );
  assert.equal(resolveHwAccel({ env: "nvidia", nvidia: true, dri: false, memory, now }), "nvidia");
});

test("hw memory roundtrips", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muvis-hw-"));
  const file = path.join(dir, "hwaccel.json");
  saveHwMemory(file, { mode: "nvidia", ok: false, at: now });
  assert.deepEqual(loadHwMemory(file), { mode: "nvidia", ok: false, at: now });
  fs.writeFileSync(file, "{");
  assert.equal(loadHwMemory(file), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
