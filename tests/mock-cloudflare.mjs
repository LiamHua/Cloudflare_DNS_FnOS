// In-memory stand-in for the Cloudflare API, used by the tests and the local preview.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
export const GOOD_TOKEN = "test-token-for-mock-cloudflare-0001";
const id = () => randomBytes(16).toString("hex");

export async function startMock({ zoneCount = 60 } = {}) {
  const zones = Array.from({ length: zoneCount }, (_, i) => ({
    id: id(), name: i ? `site${String(i).padStart(2, "0")}.example.net` : "example.com",
    status: i === 1 ? "pending" : "active", account: { name: "Mock" } }));
  const Z = zones[0].id;
  const mk = (r) => ({ id: id(), ttl: 1, proxied: false, proxiable: ["A", "AAAA", "CNAME"].includes(r.type), comment: null, meta: {}, ...r });
  const db = new Map(zones.map((z) => [z.id, []]));
  db.set(Z, [
    mk({ type: "A", name: "example.com", content: "203.0.113.10", proxied: true }),
    mk({ type: "A", name: "nas.example.com", content: "203.0.113.20", ttl: 300, comment: "家里的飞牛" }),
    mk({ type: "CNAME", name: "www.example.com", content: "example.com", proxied: true }),
    mk({ type: "MX", name: "example.com", content: "mx1.example.com", priority: 10 }),
    mk({ type: "TXT", name: "example.com", content: '"v=spf1 include:_spf.example.com ~all"' }),
    mk({ type: "TXT", name: "xss.example.com", content: '"<img src=x onerror=window.__xss=1>"' }),
    mk({ type: "TXT", name: "dkim._domainkey.example.com", content: `"v=DKIM1; k=rsa; p=${"MIIBIjANBgkq".repeat(30)}"` }),
    mk({ type: "SRV", name: "_sip._tcp.example.com", content: "10 5 5060 sip.example.com", data: { priority: 10, weight: 5, port: 5060, target: "sip.example.com" } }),
    mk({ type: "CAA", name: "example.com", content: '0 issue "letsencrypt.org"', data: { flags: 0, tag: "issue", value: "letsencrypt.org" } }),
    mk({ type: "HTTPS", name: "example.com", content: '1 . alpn="h3,h2"', data: { priority: 1, target: ".", value: 'alpn="h3,h2"' } }),
    mk({ type: "AAAA", name: "tunnel.example.com", content: "100::", meta: { read_only: true } }),
  ]);
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(req.url, "http://x");
    calls.push({ method: req.method, path: url.pathname, body });
    const send = (status, v) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    const ok = (result, info) => send(200, { success: true, errors: [], result, result_info: info });
    const err = (status, code, message) => send(status, { success: false, errors: [{ code, message }], result: null });
    if (req.headers.authorization !== `Bearer ${GOOD_TOKEN}`) return err(403, 9109, "Invalid access token");
    const page = (list) => {
      const n = +url.searchParams.get("per_page"), p = +url.searchParams.get("page");
      ok(list.slice((p - 1) * n, p * n), { page: p, total_pages: Math.ceil(list.length / n) });
    };
    if (url.pathname === "/zones") return page(zones);
    const m = /^\/zones\/(\w+)\/dns_records(?:\/(\w+))?$/.exec(url.pathname);
    const list = m && db.get(m[1]);
    if (!list) return err(404, 7003, "Could not route");
    if (m[2] === "export") { res.end(list.map((r) => `${r.name}.\t${r.ttl}\tIN\t${r.type}\t${r.content}`).join("\n")); return; }
    const fill = (r) => { if (r.type === "SRV") r.content = Object.values(r.data).join(" "); if (r.type === "CAA") r.content = `${r.data.flags} ${r.data.tag} "${r.data.value}"`; return r; };
    if (req.method === "GET") return page(list);
    if (req.method === "POST") {
      const rec = fill(mk(body));
      if (list.some((r) => r.type === rec.type && r.name === rec.name && r.content === rec.content)) return err(400, 81058, "An identical record already exists.");
      list.push(rec);
      return ok(rec);
    }
    const rec = list.find((r) => r.id === m[2]);
    if (!rec) return err(404, 81044, "Record does not exist.");
    if (req.method === "PATCH") return ok(fill(Object.assign(rec, body)));
    list.splice(list.indexOf(rec), 1);
    ok({ id: rec.id });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${server.address().port}`, zones, db, calls, close: () => { server.close(); server.closeAllConnections(); } };
}
