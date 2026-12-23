import { chmodSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { createHandler } from "./app.mjs";
import { createStore } from "./store.mjs";

const { SOCKET_PATH, WWW_DIR, CONFIG_DIR, GATEWAY_PREFIX } = process.env;
if (!SOCKET_PATH || !WWW_DIR || !CONFIG_DIR || !GATEWAY_PREFIX) {
  console.error("SOCKET_PATH, WWW_DIR, CONFIG_DIR and GATEWAY_PREFIX are required");
  process.exit(1);
}

// Node gives each address 250 ms by default, too short for slow links to Cloudflare.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

const server = createServer(
  createHandler({ prefix: GATEWAY_PREFIX, wwwDir: WWW_DIR, store: createStore(CONFIG_DIR) }),
);
server.on("error", (err) => {
  console.error(`Server error: ${err.message}`);
  process.exit(1);
});
rmSync(SOCKET_PATH, { force: true });
server.listen(SOCKET_PATH, () => {
  chmodSync(SOCKET_PATH, 0o666); // The fnOS gateway runs as another user.
  console.log(`${new Date().toISOString()} listening on ${SOCKET_PATH}`);
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
