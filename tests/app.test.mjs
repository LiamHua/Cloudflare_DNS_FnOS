import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHandler } from "../cfdns/app/server/app.mjs";
import { createClient } from "../cfdns/app/server/cloudflare.mjs";
import { createStore } from "../cfdns/app/server/store.mjs";
import { GOOD_TOKEN, startMock } from "./mock-cloudflare.mjs";

let cf, server, base, dir, Z;
const logs = [];
before(async () => {
  cf = await startMock();
  Z = cf.zones[0].id;
  dir = await mkdtemp(join(tmpdir(), "cfdns-"));
  server = createServer(createHandler({ prefix: "/app/com-liamhua-cfdns", store: createStore(dir), apiBase: cf.base,
    wwwDir: fileURLToPath(new URL("../cfdns/app/www", import.meta.url)), log: (l) => logs.push(l) }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/app/com-liamhua-cfdns`;
});
after(async () => { cf.close(); server.close(); server.closeAllConnections(); await rm(dir, { recursive: true }); });

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: {
    "x-trim-isadmin": "true", "x-trim-username": "admin", "x-cfdns": "1",
    ...(body ? { "content-type": "application/json" } : {}), ...headers } });
  return { status: res.status, ...(await res.json()) };
}
const rec = (o) => ({ type: "A", name: "t.example.com", content: "192.0.2.1", ttl: 1, comment: "", ...o });
const add = (o) => call("POST", `/api/zones/${Z}/records`, rec(o));

test("serves the page with and without a trailing slash, and nothing else", async () => {
  for (const p of ["", "/", "?a=1", "/app.js", "/style.css"]) assert.equal((await fetch(base + p)).status, 200, p);
  for (const p of ["/server/main.mjs", "/..%2fserver/main.mjs", "/token.json"]) assert.equal((await fetch(base + p)).status, 404, p);
});
test("rejects non-admins, missing identity and cross-site calls", async () => {
  assert.equal((await call("GET", "/api/status", null, { "x-trim-isadmin": "false" })).code, "not_admin");
  assert.equal((await fetch(`${base}/api/status`, { headers: { "x-cfdns": "1" } })).status, 403);
  assert.equal((await call("GET", "/api/status", null, { "x-cfdns": "" })).status, 403);
});
test("a bad token is refused and not saved; a good one is saved and never returned", async () => {
  assert.equal((await call("GET", "/api/zones")).code, "no_token");
  assert.equal((await call("PUT", "/api/token", { token: "short" })).status, 400);
  const bad = await call("PUT", "/api/token", { token: "x".repeat(40) });
  assert.equal(bad.status, 422);
  assert.equal(bad.code, "cf_auth");
  assert.equal((await call("GET", "/api/status")).data.configured, false);
  assert.equal((await call("PUT", "/api/token", { token: GOOD_TOKEN })).data.zones, 60);
  assert.deepEqual((await call("GET", "/api/status")).data, { configured: true });
  assert.equal((await call("PUT", "/api/token", { token: "x".repeat(40) })).status, 422);
  assert.ok((await readFile(join(dir, "token.json"), "utf8")).includes(GOOD_TOKEN));
});
test("reads every page of zones", async () => {
  assert.equal((await call("GET", "/api/zones")).data.length, 60);
});
test("creates, edits, toggles and deletes a record", async () => {
  const made = await add({ comment: "c", ttl: 300 });
  assert.equal(made.status, 200);
  const path = `/api/zones/${Z}/records/${made.data.id}`;
  assert.equal((await add({})).status, 422);
  assert.equal((await call("PATCH", path, rec({ content: "192.0.2.2", ttl: 600 }))).data.content, "192.0.2.2");
  const on = await call("PUT", `${path}/proxied`, { proxied: true });
  assert.deepEqual([on.data.proxied, on.data.ttl, on.data.content], [true, 1, "192.0.2.2"]);
  assert.equal((await call("DELETE", path)).status, 200);
  assert.match((await call("DELETE", path)).error, /不存在/);
});
test("sends each type in the shape Cloudflare expects", async () => {
  const sent = async (o) => { const r = await add(o); assert.equal(r.status, 200, r.error); return cf.calls.at(-1).body; };
  assert.deepEqual((await sent({ type: "SRV", name: "_x._tcp.example.com", priority: "1", weight: "2", port: "3", target: "h.example.com" })).data,
    { priority: 1, weight: 2, port: 3, target: "h.example.com" });
  assert.deepEqual((await sent({ type: "CAA", flags: "0", tag: "issue", value: "ca.example" })).data, { flags: 0, tag: "issue", value: "ca.example" });
  assert.equal((await sent({ type: "MX", content: "mx.example.com", priority: "0" })).priority, 0);
  assert.equal((await sent({ type: "CNAME", name: "中文.example.com", content: "a.example.com" })).name, "xn--fiq228c.example.com");
  const proxied = await sent({ name: "p.example.com", proxied: true, ttl: 300 });
  assert.equal(proxied.ttl, 1);
  assert.ok(!("proxied" in (await sent({ type: "TXT", content: "hi", proxied: true }))));
});
test("rejects invalid input before calling Cloudflare", async () => {
  const before = cf.calls.length;
  for (const o of [{ content: "999.1.1.1" }, { type: "AAAA" }, { type: "CNAME", content: "https://a.com/" }, { ttl: 5 }, { ttl: "" },
    { name: "" }, { type: "MX", content: "m.example.com", priority: "" }, { type: "SOA" }, { type: "TXT", content: " " }])
    assert.equal((await add(o)).status, 400, JSON.stringify(o));
  assert.equal(cf.calls.length, before);
});
test("exports a zone", async () => {
  assert.match((await call("GET", `/api/zones/${Z}/export`)).data.text, /nas\.example\.com/);
});
test("reports an unreachable Cloudflare and warns that a write may have applied", async () => {
  const c = createClient({ token: "t", base: "http://127.0.0.1:1" });
  await assert.rejects(c.listZones(), /无法连接/);
  await assert.rejects(c.deleteRecord("z", "r"), /可能已经生效/);
});
test("removes the token, and logs changes without it", async () => {
  await call("DELETE", "/api/token");
  assert.equal((await call("GET", "/api/status")).data.configured, false);
  assert.ok(logs.some((l) => l.includes("record.delete")));
  assert.ok(!logs.join("\n").includes(GOOD_TOKEN));
  assert.ok(!logs.join("\n").includes("Unexpected"));
});
test("every file uses the package name from the manifest", async () => {
  const read = (p) => readFile(new URL(`../cfdns/${p}`, import.meta.url), "utf8");
  const manifest = Object.fromEntries((await read("manifest")).split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s, 2)));
  const name = manifest.appname, path = `/app/${name}`;
  // No dots: with com.liamhua.cfdns the fnOS gateway answered 404 for /app/{appname}.
  assert.match(name, /^(?=.{5,30}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/);
  const entry = JSON.parse(await read("app/ui/config"))[".url"][manifest.desktop_applaunchname];
  assert.ok(manifest.desktop_applaunchname.startsWith(`${name}.`));
  assert.deepEqual([entry.gatewayPrefix, entry.url], [path, path]);
  assert.ok((await read("cmd/main")).includes(`GATEWAY_PREFIX="${path}"`));
  assert.ok((await read("app/www/app.js")).includes(`"${path}/api"`));
  const links = [...(await read("app/www/index.html")).matchAll(/"(\/app\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(links, [`${path}/style.css`, `${path}/app.js`]);
});
