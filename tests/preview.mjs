// Local preview against the mock API: node tests/preview.mjs  (fakes the fnOS admin headers)
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler } from "../cfdns/app/server/app.mjs";
import { createStore } from "../cfdns/app/server/store.mjs";
import { GOOD_TOKEN, startMock } from "./mock-cloudflare.mjs";
const cf = await startMock({ zoneCount: Number(process.argv[2] ?? 2) });
const handle = createHandler({ prefix: "/app/com-liamhua-cfdns", store: createStore(await mkdtemp(join(tmpdir(), "cfdns-"))), apiBase: cf.base,
  wwwDir: fileURLToPath(new URL("../cfdns/app/www", import.meta.url)) });
createServer((req, res) => {
  req.headers["x-trim-isadmin"] = "true";
  req.headers["x-trim-username"] = "admin";
  handle(req, res);
}).listen(Number(process.argv[3] ?? 8787), "127.0.0.1", () => console.log(`http://127.0.0.1:${process.argv[3] ?? 8787}/app/com-liamhua-cfdns  token: ${GOOD_TOKEN}`));
