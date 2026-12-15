import assert from "node:assert/strict";
import test from "node:test";
import { resolveTranscoderBackend } from "./runtimePaths.ts";

test("resolveTranscoderBackend respects explicit docker/native", () => {
  assert.equal(resolveTranscoderBackend({ MUVIS_TRANSCODER: "docker" }), "docker");
  assert.equal(resolveTranscoderBackend({ MUVIS_TRANSCODER: "native" }), "native");
});
