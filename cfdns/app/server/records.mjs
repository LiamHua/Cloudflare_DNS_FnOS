// Turns form input into a Cloudflare DNS record body, rejecting bad values early.
import { isIPv4, isIPv6 } from "node:net";
import { domainToASCII } from "node:url";

export class InputError extends Error {}

export const EDITABLE = ["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV", "CAA", "PTR"];
const PROXIABLE = ["A", "AAAA", "CNAME"];

const fail = (msg) => {
  throw new InputError(msg);
};

function str(value, label, { max = 253, optional = false } = {}) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") fail(`${label}格式不正确`);
  const s = value.trim();
  if (!s && !optional) fail(`请填写${label}`);
  if (s.length > max) fail(`${label}过长（最多 ${max} 个字符）`);
  return s;
}

function int(value, label, min, max) {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) fail(`${label}必须是 ${min} 到 ${max} 之间的整数`);
  return n;
}

function host(value, label) {
  let s = str(value, label);
  if (/[^\x00-\x7f]/.test(s)) s = domainToASCII(s) || fail(`${label}不是有效的域名`);
  if (/[\s/:@"\\]/.test(s)) fail(`${label}只能填写域名，不能包含空格、斜杠或端口`);
  return s;
}

export function buildRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("请求内容不正确");
  const { type } = input;
  if (!EDITABLE.includes(type)) fail("暂不支持编辑这种类型的记录");

  const body = {
    type,
    name: host(input.name, "名称"),
    ttl: input.ttl === 1 || input.ttl === "1" ? 1 : int(input.ttl, "TTL", 30, 86400),
    comment: str(input.comment, "备注", { max: 500, optional: true }),
  };

  if (type === "SRV") {
    body.data = {
      priority: int(input.priority, "优先级", 0, 65535),
      weight: int(input.weight, "权重", 0, 65535),
      port: int(input.port, "端口", 0, 65535),
      target: host(input.target, "目标主机"),
    };
  } else if (type === "CAA") {
    const tag = str(input.tag, "标签");
    if (!/^[a-z0-9]+$/i.test(tag)) fail("标签格式不正确");
    body.data = { flags: int(input.flags, "标志", 0, 255), tag, value: str(input.value, "值") };
  } else if (type === "A") {
    body.content = str(input.content, "IPv4 地址");
    if (!isIPv4(body.content)) fail("IPv4 地址格式不正确");
  } else if (type === "AAAA") {
    body.content = str(input.content, "IPv6 地址");
    if (!isIPv6(body.content)) fail("IPv6 地址格式不正确");
  } else if (type === "TXT") {
    body.content = str(input.content, "文本内容", { max: 4096 });
  } else {
    body.content = host(input.content, "目标主机");
  }
  if (type === "MX") body.priority = int(input.priority, "优先级", 0, 65535);

  if (PROXIABLE.includes(type)) {
    body.proxied = input.proxied === true;
    if (body.proxied) body.ttl = 1; // Cloudflare requires automatic TTL when proxied.
  }
  return body;
}

export function buildProxyChange(input) {
  if (typeof input?.proxied !== "boolean") fail("代理状态不正确");
  return input.proxied ? { proxied: true, ttl: 1 } : { proxied: false };
}
