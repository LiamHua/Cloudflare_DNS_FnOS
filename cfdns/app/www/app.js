const API = "/app/com-liamhua-cfdns/api";
const $ = (id) => document.getElementById(id);
const EDITABLE = ["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV", "CAA", "PTR"];
const PROXIABLE = ["A", "AAAA", "CNAME"];
const TTLS = [[1, "自动"], [60, "1 分钟"], [120, "2 分钟"], [300, "5 分钟"], [600, "10 分钟"], [900, "15 分钟"],
  [1800, "30 分钟"], [3600, "1 小时"], [7200, "2 小时"], [18000, "5 小时"], [43200, "12 小时"], [86400, "1 天"]];
const TARGET = { key: "content", label: "目标主机", placeholder: "target.example.com", wide: true };
const num = (key, label, value) => ({ key, label, value, number: true });
const FIELDS = {
  A: [{ key: "content", label: "IPv4 地址", placeholder: "203.0.113.10", wide: true }],
  AAAA: [{ key: "content", label: "IPv6 地址", placeholder: "2001:db8::1", wide: true }],
  CNAME: [TARGET], NS: [TARGET], PTR: [TARGET],
  TXT: [{ key: "content", label: "文本内容", wide: true }],
  MX: [{ ...TARGET, label: "邮件服务器", wide: false }, num("priority", "优先级", 10)],
  SRV: [num("priority", "优先级", 10), num("weight", "权重", 5), num("port", "端口", ""), { key: "target", label: "目标主机" }],
  CAA: [num("flags", "标志", 0), { key: "tag", label: "标签", options: ["issue", "issuewild", "iodef"] },
    { key: "value", label: "值", placeholder: "letsencrypt.org", wide: true }],
};

let zones = [];
let zone = null;
let records = [];
let editing = null;
let loadId = 0;
let typeFilter = "";

async function api(method, path, body) {
  let res, data;
  try {
    res = await fetch(API + path, {
      method,
      headers: { "X-CFDNS": "1", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
    });
    data = await res.json();
  } catch {
    throw new Error("无法连接应用服务。请确认应用正在运行，且飞牛登录没有过期。");
  }
  if (!data.ok) throw Object.assign(new Error(data.error), { code: data.code });
  return data.data;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function iconButton(name, label, onclick, className = "") {
  const button = el("button", { type: "button", className: `icon ${className}`, title: label, onclick }, icon(name));
  button.setAttribute("aria-label", label);
  return button;
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4000);
}

function showError(id, message) {
  $(id).textContent = message || "";
  $(id).hidden = !message;
}

function show(view) {
  for (const id of ["setup", "blocked", "manager"]) $(id).hidden = id !== view;
}

function block(title, text) {
  $("blocked-title").textContent = title;
  $("blocked-text").textContent = text;
  show("blocked");
}

async function busy(button, run) {
  button.disabled = true;
  try {
    return await run();
  } finally {
    button.disabled = false;
  }
}

/* ---------- Token ---------- */

function openSetup(canCancel, error) {
  $("token").value = "";
  $("token-cancel").hidden = !canCancel;
  showError("token-error", error);
  show("setup");
  $("token").focus();
}

$("token-form").addEventListener("submit", (e) => {
  e.preventDefault();
  busy(e.submitter ?? $("token-form").querySelector(".primary"), async () => {
    showError("token-error");
    try {
      const { zones: count } = await api("PUT", "/token", { token: $("token").value.trim() });
      $("token").value = "";
      toast(count ? `已连接，共 ${count} 个域名` : "Token 已保存");
      zone = null;
      await loadZones();
    } catch (err) {
      showError("token-error", err.message);
    }
  });
});
$("token-cancel").addEventListener("click", () => show("manager"));
$("settings").addEventListener("click", () => $("token-settings").showModal());
$("token-replace").addEventListener("click", () => {
  $("token-settings").close();
  openSetup(true);
});
$("token-remove").addEventListener("click", () => {
  $("token-settings").close();
  ask({
    title: "移除 Token？",
    text: "移除后需要重新填写 Token 才能管理解析。Cloudflare 上的记录不受影响，Token 本身也不会失效；如需作废，请到 Cloudflare 删除它。",
    ok: "移除",
    danger: true,
    run: async () => {
      await api("DELETE", "/token");
      openSetup(false);
    },
  });
});

/* ---------- Zones ---------- */

async function loadZones() {
  try {
    zones = await api("GET", "/zones");
  } catch (err) {
    if (err.code === "no_token") return openSetup(false);
    if (err.code === "cf_auth") return openSetup(false, err.message);
    return block("无法读取域名", err.message);
  }
  zones.sort((a, b) => a.name.localeCompare(b.name));
  if (!zones.length)
    return block("没有可管理的域名", "Token 有效，但看不到任何域名。请在 Cloudflare 检查它是否有 Zone / Zone / Read 权限，以及 Zone Resources 是否包含你的域名，改好后点重试。");
  show("manager");
  $("zone-button").disabled = zones.length < 2; // Nothing to switch to: just show the name.
  const wanted = zone?.id ?? lastZone();
  await selectZone(zones.find((z) => z.id === wanted) ?? zones[0]);
}

// Storage can be unavailable inside an embedded page; remembering is only a convenience.
function lastZone(id) {
  try {
    if (id) localStorage.setItem("cfdns.zone", id);
    return localStorage.getItem("cfdns.zone");
  } catch {
    return null;
  }
}

function toggleMenu(open) {
  $("zone-menu").hidden = !open;
  $("zone-button").setAttribute("aria-expanded", open);
  if (!open) return;
  renderZones();
  $("zones").querySelector("[aria-current]")?.focus();
}
$("zone-button").addEventListener("click", () => toggleMenu($("zone-menu").hidden));
document.addEventListener("pointerdown", (e) => {
  if (!$("switcher").contains(e.target)) toggleMenu(false);
});
$("switcher").addEventListener("focusout", (e) => {
  if (e.relatedTarget && !$("switcher").contains(e.relatedTarget)) toggleMenu(false);
});
$("switcher").addEventListener("keydown", (e) => {
  if ($("zone-menu").hidden) return;
  const items = [...$("zones").querySelectorAll("button")];
  const at = items.indexOf(document.activeElement);
  if (e.key === "Escape") {
    toggleMenu(false);
    $("zone-button").focus();
  } else if (e.key === "ArrowDown") items[Math.min(at + 1, items.length - 1)]?.focus();
  else if (e.key === "ArrowUp") items[Math.max(at - 1, 0)]?.focus();
  else return;
  e.preventDefault();
});

function renderZones() {
  $("zones").replaceChildren(...zones.map((z) => {
    const button = el("button", { type: "button", onclick: () => pickZone(z) },
      el("span", { className: z.status === "active" ? "dot" : "dot off" }), el("span", { className: "zone" }, z.name));
    if (z.status !== "active") button.append(el("small", { textContent: "未激活" }));
    if (z.id === zone?.id) {
      button.setAttribute("aria-current", "true");
      button.append(icon("check"));
    }
    return button;
  }));
}

function pickZone(z) {
  toggleMenu(false);
  $("zone-button").focus();
  selectZone(z);
}

async function selectZone(next) {
  if (zone?.id !== next.id) {
    $("search").value = "";
    typeFilter = "";
  }
  zone = next;
  lastZone(zone.id);
  $("zone-dot").className = zone.status === "active" ? "dot" : "dot off";
  $("zone-name").textContent = zone.name;
  $("zone-notice").hidden = zone.status === "active";
  $("zone-notice").textContent = "这个域名还没有在 Cloudflare 激活，这里的解析记录可能尚未生效。";
  await loadRecords();
}

/* ---------- Records ---------- */

async function loadRecords() {
  const id = ++loadId;
  records = [];
  $("records").replaceChildren();
  $("types").replaceChildren();
  $("empty").hidden = false;
  $("empty").textContent = "正在读取解析记录…";
  $("add").disabled = $("export").disabled = true;
  try {
    const list = await api("GET", `/zones/${zone.id}/records`);
    if (id !== loadId) return; // Another domain was picked meanwhile.
    records = list;
    $("add").disabled = $("export").disabled = false;
    renderRecords();
  } catch (err) {
    if (id === loadId) $("empty").textContent = err.message;
  }
}

const ttlText = (ttl) => TTLS.find(([v]) => v === ttl)?.[1] ?? `${ttl} 秒`;
const describe = (r) => `${r.type}  ${r.name}  →  ${r.content}`;

function renderTypes() {
  const counts = new Map();
  for (const r of records) counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
  if (!counts.has(typeFilter)) typeFilter = "";
  const chip = (value, label, count) => {
    const button = el("button", { type: "button", onclick: () => { typeFilter = value; renderRecords(); } },
      label, el("span", { textContent: count }));
    button.setAttribute("aria-pressed", value === typeFilter);
    return button;
  };
  const focused = $("types").contains(document.activeElement);
  $("types").replaceChildren(chip("", "全部", records.length),
    ...[...counts].sort(([a], [b]) => a.localeCompare(b)).map(([type, count]) => chip(type, type, count)));
  if (focused) $("types").querySelector('[aria-pressed="true"]').focus();
}

function renderRecords() {
  renderTypes();
  const q = $("search").value.trim().toLowerCase();
  const rows = records
    .filter((r) => (!typeFilter || r.type === typeFilter) &&
      (!q || `${r.name}\n${r.content}\n${r.comment}`.toLowerCase().includes(q)))
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  $("records").replaceChildren(...rows.map(renderRow));
  $("empty").hidden = rows.length > 0;
  $("empty").textContent = records.length ? "没有符合条件的记录" : "还没有解析记录，点“添加记录”创建第一条";
}

function nameCell(r) {
  const short = shortName(r.name);
  const cell = el("td", { className: "name" }, el("b", { textContent: short }));
  if (short !== r.name) cell.append(el("span", { textContent: short === "@" ? ` ${zone.name}` : `.${zone.name}` }));
  cell.title = r.name;
  if (r.comment) cell.append(el("small", { textContent: r.comment }));
  return cell;
}

function renderRow(r) {
  const badge = el("span", { className: "badge" }, r.type);
  badge.dataset.type = r.type;

  const content = el("td", { className: "content" }, el("span", { textContent: r.content, title: r.content }));
  if (r.type === "MX" && r.priority !== null) content.append(el("small", { textContent: `优先级 ${r.priority}` }));

  const proxy = el("td", { className: "proxied" });
  if (PROXIABLE.includes(r.type)) {
    const button = el("button", {
      type: "button", className: "proxy", onclick: () => toggleProxy(r),
      disabled: r.locked || (!r.proxiable && !r.proxied),
    }, el("i"), r.proxied ? "已代理" : "仅 DNS");
    button.setAttribute("role", "switch");
    button.setAttribute("aria-checked", r.proxied);
    button.setAttribute("aria-label", `${r.name} 的 Cloudflare 代理`);
    proxy.append(button);
  }

  const ops = el("td", { className: "ops" });
  if (r.locked) ops.append(el("small", { textContent: "由 Cloudflare 管理" }));
  else {
    if (EDITABLE.includes(r.type)) ops.append(iconButton("edit", `编辑 ${r.name}`, () => openEditor(r)));
    ops.append(iconButton("trash", `删除 ${r.name}`, () => removeRecord(r), "danger"));
  }
  return el("tr", {}, el("td", { className: "type" }, badge), nameCell(r), content, proxy,
    el("td", { className: "ttl" }, ttlText(r.ttl)), ops);
}

function replaceRecord(saved) {
  records = [...records.filter((r) => r.id !== saved.id), saved];
  renderRecords();
}

function toggleProxy(r) {
  const on = !r.proxied;
  ask({
    title: on ? "开启代理？" : "关闭代理？",
    text: on ? "访问流量会经过 Cloudflare，源站 IP 不再直接出现在解析结果里。非网页类端口可能因此无法连接。"
      : "解析结果会直接显示源站地址，Cloudflare 的防护和缓存也不再生效。",
    detail: describe(r),
    ok: on ? "开启代理" : "关闭代理",
    run: async () => {
      replaceRecord(await api("PUT", `/zones/${zone.id}/records/${r.id}/proxied`, { proxied: on }));
      toast(on ? "已开启代理" : "已关闭代理");
    },
  });
}

function removeRecord(r) {
  ask({
    title: "删除这条记录？",
    text: "删除会立即提交到 Cloudflare，无法撤销。",
    detail: describe(r),
    ok: "删除",
    danger: true,
    run: async () => {
      await api("DELETE", `/zones/${zone.id}/records/${r.id}`);
      records = records.filter((x) => x.id !== r.id);
      renderRecords();
      toast("记录已删除");
    },
  });
}

$("search").addEventListener("input", renderRecords);
$("refresh").addEventListener("click", (e) => busy(e.currentTarget, loadRecords));
$("export").addEventListener("click", (e) => {
  const target = zone;
  busy(e.currentTarget, async () => {
    try {
      const { text } = await api("GET", `/zones/${target.id}/export`);
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const day = new Date().toLocaleDateString("sv-SE");
      el("a", { href: url, download: `${target.name}-${day}.txt` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      toast(err.message);
    }
  });
});

/* ---------- Editor ---------- */

const form = $("editor-form").elements;

function fullName(input) {
  const name = input.trim().replace(/\.$/, "");
  if (!name || name === "@") return zone.name;
  const lower = name.toLowerCase();
  return lower === zone.name || lower.endsWith(`.${zone.name}`) ? name : `${name}.${zone.name}`;
}
const shortName = (name) => name === zone.name ? "@" : name.endsWith(`.${zone.name}`) ? name.slice(0, -zone.name.length - 1) : name;
const updateFqdn = () => ($("fqdn").textContent = `完整域名：${fullName(form.name.value)}`);

function renderFields(values = {}) {
  const type = form.type.value;
  $("fields").replaceChildren(...FIELDS[type].map((f) => {
    const input = f.options
      ? el("select", {}, ...[...new Set([...f.options, values[f.key]].filter(Boolean))].map((o) => new Option(o, o)))
      : el("input", { spellcheck: false, placeholder: f.placeholder ?? "", inputMode: f.number ? "numeric" : "text" });
    input.name = f.key;
    input.value = values[f.key] ?? f.value ?? f.options?.[0] ?? "";
    return el("label", { className: f.wide ? "wide" : "" }, f.label, input);
  }));
  $("proxied-row").hidden = !PROXIABLE.includes(type) || (editing && !editing.proxiable && !editing.proxied);
  if ($("proxied-row").hidden) form.proxied.checked = false;
  syncTtl();
}

function syncTtl() {
  form.ttl.disabled = form.proxied.checked;
  if (form.proxied.checked) form.ttl.value = "1";
}

function openEditor(r) {
  editing = r;
  $("editor-title").textContent = r ? "编辑记录" : "添加记录";
  form.type.replaceChildren(...EDITABLE.map((t) => new Option(t, t)));
  form.type.value = r?.type ?? "A";
  form.type.disabled = Boolean(r);
  form.name.value = r ? shortName(r.name) : "";
  const ttl = r?.ttl ?? 1;
  form.ttl.replaceChildren(...TTLS.map(([v, t]) => new Option(t, v)));
  if (!TTLS.some(([v]) => v === ttl)) form.ttl.append(new Option(`${ttl} 秒`, ttl));
  form.ttl.value = String(ttl);
  form.proxied.checked = r?.proxied ?? false;
  form.comment.value = r?.comment ?? "";
  renderFields(r ? { content: r.content, priority: r.priority ?? undefined, ...r.data } : {});
  updateFqdn();
  showError("editor-error");
  $("editor").showModal();
  form.name.focus();
}

$("add").addEventListener("click", () => openEditor(null));
form.type.addEventListener("change", () => renderFields());
form.name.addEventListener("input", updateFqdn);
form.proxied.addEventListener("change", syncTtl);
$("editor-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const type = form.type.value;
  const body = {
    type, name: fullName(form.name.value), ttl: Number(form.ttl.value),
    proxied: form.proxied.checked, comment: form.comment.value,
  };
  for (const f of FIELDS[type]) body[f.key] = $("fields").querySelector(`[name="${f.key}"]`).value;
  busy($("editor-form").querySelector(".primary"), async () => {
    showError("editor-error");
    try {
      const path = `/zones/${zone.id}/records`;
      replaceRecord(editing ? await api("PATCH", `${path}/${editing.id}`, body) : await api("POST", path, body));
      $("editor").close();
      toast(editing ? "记录已更新" : "记录已添加");
    } catch (err) {
      showError("editor-error", err.message);
    }
  });
});

/* ---------- Dialogs ---------- */

let confirmRun;
function ask({ title, text, detail, ok, danger, run }) {
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-detail").textContent = detail ?? "";
  $("confirm-detail").hidden = !detail;
  $("confirm-ok").textContent = ok;
  $("confirm-ok").className = danger ? "danger" : "primary";
  showError("confirm-error");
  confirmRun = run;
  $("confirm").showModal();
}
$("confirm-form").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("confirm-ok"), async () => {
    showError("confirm-error");
    try {
      await confirmRun();
      $("confirm").close();
    } catch (err) {
      showError("confirm-error", err.message);
    }
  });
});
for (const button of document.querySelectorAll("[data-close]"))
  button.addEventListener("click", () => button.closest("dialog").close());

/* ---------- Start ---------- */

async function start() {
  try {
    const { configured } = await api("GET", "/status");
    if (configured) await loadZones();
    else openSetup(false);
  } catch (err) {
    block(err.code === "not_admin" ? "没有权限" : "无法打开", err.message);
  }
}
$("blocked-retry").addEventListener("click", (e) => busy(e.currentTarget, start));
start();
