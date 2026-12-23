// Cloudflare API v4 client: only the calls this app needs.
export const CF_API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 20_000;

export class CloudflareError extends Error {
  constructor(message, { status = 0, code = 0, auth = false } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.auth = auth;
  }
}

const HINTS = {
  81044: "该记录不存在，可能已被删除，请刷新列表",
  81053: "同名的 A、AAAA 或 CNAME 记录已存在",
  81054: "同名的 CNAME 记录已存在，不能再添加其他记录",
  81057: "完全相同的记录已存在",
  81058: "完全相同的记录已存在",
};

function toError(status, body) {
  const first = body?.errors?.[0] ?? {};
  const detail = [first.message, ...(first.error_chain ?? []).map((e) => e.message)]
    .filter(Boolean)
    .join("；");
  const suffix = detail ? `（Cloudflare：${detail}）` : "";
  const auth = status === 401 || status === 403 || [6003, 9109, 10000].includes(first.code);
  let text;
  if (auth) text = "Token 无效、已过期，或缺少所需权限";
  else if (status === 429) text = "请求过于频繁，已被 Cloudflare 限流，请稍后再试";
  else if (HINTS[first.code]) text = HINTS[first.code];
  else if (status >= 500) text = "Cloudflare 服务暂时异常，请稍后再试";
  else text = "Cloudflare 拒绝了这次请求";
  return new CloudflareError(text + suffix, { status, code: first.code, auth });
}

export function createClient({ token, base = CF_API, timeoutMs = TIMEOUT_MS }) {
  async function send(method, path, body) {
    let res, text;
    try {
      res = await fetch(base + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
      text = await res.text();
    } catch (err) {
      const why = err.name === "TimeoutError" ? "超时" : err.cause?.code || err.message;
      // A write that timed out may still have been applied.
      const note = method === "GET" ? "" : "。操作可能已经生效，请刷新后确认";
      throw new CloudflareError(`NAS 无法连接 Cloudflare 接口（${why}）${note}`);
    }
    return { res, text };
  }

  async function json(method, path, body) {
    const { res, text } = await send(method, path, body);
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    if (!res.ok || !data?.success) throw toError(res.status, data);
    return data;
  }

  async function all(path, perPage) {
    const out = [];
    for (let page = 1; ; page++) {
      const data = await json("GET", `${path}?per_page=${perPage}&page=${page}`);
      out.push(...data.result);
      if (page >= (data.result_info?.total_pages ?? 1)) return out;
    }
  }

  const records = (zone) => `/zones/${zone}/dns_records`;
  return {
    listZones: () => all("/zones", 50),
    listRecords: (zone) => all(records(zone), 500),
    createRecord: async (zone, body) => (await json("POST", records(zone), body)).result,
    updateRecord: async (zone, id, body) =>
      (await json("PATCH", `${records(zone)}/${id}`, body)).result,
    deleteRecord: async (zone, id) => (await json("DELETE", `${records(zone)}/${id}`)).result,
    exportZone: async (zone) => {
      const { res, text } = await send("GET", `${records(zone)}/export`);
      if (res.ok) return text;
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {}
      throw toError(res.status, data);
    },
  };
}
