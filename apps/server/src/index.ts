import { ensureTranscoder, stopTranscoder } from "./gocoder.ts";
import { loadRepoEnv } from "./loadEnv.ts";
import { lanUrls, startServer } from "./server.ts";
import { stopShare } from "./share.ts";

loadRepoEnv();
void ensureTranscoder();
const port = Number(process.env.PORT || 8787);
const running = await startServer(port);
console.log(`Muvis Party en ${lanUrls(running.port).join("  ")}`);
console.log(`Admin (solo esta PC): http://127.0.0.1:${running.adminPort}`);
console.log("Web de desarrollo: http://127.0.0.1:5173");

const shutdown = async () => {
  stopShare();
  await stopTranscoder();
  await running.close();
  process.exit(0);
};

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
