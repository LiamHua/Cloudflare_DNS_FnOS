// HTTP handler: static page plus a fixed set of API routes behind the fnOS gateway.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CloudflareError, createClient } from "./cloudflare.mjs";
import { InputError, buildProxyChange, buildRecord } from "./records.mjs";

const MAX_BODY = 64 * 1024;
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
const ID = "([a-f0-9]{32})";

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? ""))
    throw new HttpError(415, "请求格式不正确");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "请求内容过大");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "请求格式不正确");
  }
}

const zoneView = (z) => ({ id: z.id, name: z.name, status: z.status, account: z.account?.name ?? "" });
const recordView = (r) => ({
  id: r.id,
  type: r.type,
  name: r.name,
  content: r.content ?? "",
  data: r.data ?? null,
  priority: r.priority ?? null,
  ttl: r.ttl,
  proxied: r.proxied === true,
  proxiable: r.proxiable === true,
  comment: r.comment ?? "",
  locked: r.locked === true || r.meta?.read_only === true,
});

export function createHandler({ prefix, wwwDir, store, apiBase, log = console.log }) {
  async function client() {
    const token = await store.get();
    if (!token) throw new HttpError(409, "请先设置 Cloudflare API Token", "no_token");
    return createClient({ token, base: apiBase });
  }
  const audit = (user, action, detail) =>
    log(JSON.stringify({ time: new Date().toISOString(), user, action, ...detail }));
  const brief = (r) => ({ type: r?.type, name: r?.name, content: r?.content });

  const routes = [
    ["GET", "/api/status", async () => ({ configured: Boolean(await store.get()) })],
    ["PUT", "/api/token", async ({ req, user }) => {
      const token = (await readJson(req))?.token;
      if (typeof token !== "string" || !/^[\w-]{20,300}$/.test(token.trim()))
        throw new HttpError(400, "Token 格式不正确，请完整复制 Cloudflare 生成的 API Token");
      const zones = await createClient({ token: token.trim(), base: apiBase }).listZones();
      await store.set(token.trim());
      audit(user, "token.set", { zones: zones.length });
      return { zones: zones.length };
    }],
    ["DELETE", "/api/token", async ({ user }) => {
      await store.clear();
      audit(user, "token.clear", {});
      return {};
    }],
    ["GET", "/api/zones", async () => (await (await client()).listZones()).map(zoneView)],
    ["GET", `/api/zones/${ID}/records`, async ({ params: [zone] }) =>
      (await (await client()).listRecords(zone)).map(recordView)],
    ["GET", `/api/zones/${ID}/export`, async ({ params: [zone] }) => ({
      text: await (await client()).exportZone(zone),
    })],
    ["POST", `/api/zones/${ID}/records`, async ({ req, user, params: [zone] }) => {
      const body = buildRecord(await readJson(req));
      const result = await (await client()).createRecord(zone, body);
      audit(user, "record.create", { zone, id: result.id, ...brief(result) });
      return recordView(result);
    }],
    ["PATCH", `/api/zones/${ID}/records/${ID}`, async ({ req, user, params: [zone, id] }) => {
      const body = buildRecord(await readJson(req));
      const result = await (await client()).updateRecord(zone, id, body);
      audit(user, "record.update", { zone, id, ...brief(result) });
      return recordView(result);
    }],
    ["PUT", `/api/zones/${ID}/records/${ID}/proxied`, async ({ req, user, params: [zone, id] }) => {
      const body = buildProxyChange(await readJson(req));
      const result = await (await client()).updateRecord(zone, id, body);
      audit(user, "record.proxied", { zone, id, ...brief(result), proxied: result.proxied });
      return recordView(result);
    }],
    ["DELETE", `/api/zones/${ID}/records/${ID}`, async ({ user, params: [zone, id] }) => {
      await (await client()).deleteRecord(zone, id);
      audit(user, "record.delete", { zone, id });
      return {};
    }],
  ].map(([method, path, run]) => ({ method, pattern: new RegExp(`^${path}$`), run }));

  async function api(req, path) {
    // The gateway authenticates the session; who may manage DNS is decided here.
    if (req.headers["x-trim-isadmin"] !== "true")
      throw new HttpError(403, "只有飞牛管理员可以管理 DNS", "not_admin");
    // Browsers cannot add this header cross-site without a preflight, which is never granted.
    if (req.headers["x-cfdns"] !== "1") throw new HttpError(403, "请求来源不正确");
    let known = false;
    for (const { method, pattern, run } of routes) {
      const match = pattern.exec(path);
      if (!match) continue;
      known = true;
      if (method !== req.method) continue;
      const user = String(req.headers["x-trim-username"] ?? "");
      return run({ req, user, params: match.slice(1) });
    }
    throw known ? new HttpError(405, "不支持的操作") : new HttpError(404, "接口不存在");
  }

  return async function handle(req, res) {
    const reply = (status, type, body) => {
      res.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const json = (status, value) =>
      reply(status, "application/json; charset=utf-8", JSON.stringify(value));

    let path = req.url.split("?", 1)[0];
    if (path === prefix || path.startsWith(`${prefix}/`)) path = path.slice(prefix.length) || "/";
    try {
      if (path.startsWith("/api/")) return json(200, { ok: true, data: await api(req, path) });
      const file = STATIC[path];
      if (!file) return reply(404, "text/plain; charset=utf-8", "Not found");
      if (req.method !== "GET" && req.method !== "HEAD")
        return reply(405, "text/plain; charset=utf-8", "Method not allowed");
      return reply(200, file[1], await readFile(join(wwwDir, file[0])));
    } catch (err) {
      if (res.headersSent) return res.destroy();
      if (err instanceof HttpError) return json(err.status, { ok: false, error: err.message, code: err.code });
      if (err instanceof InputError) return json(400, { ok: false, error: err.message });
      // 422/502, never 401/403: those would read as a problem with the fnOS session.
      if (err instanceof CloudflareError)
        return json(err.status >= 400 && err.status < 500 ? 422 : 502, {
          ok: false,
          error: err.message,
          code: err.auth ? "cf_auth" : undefined,
        });
      log(`Unexpected error: ${err.stack}`);
      return json(500, { ok: false, error: "应用内部错误，请查看应用日志" });
    }
  };
}
