import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BridgeError, createBridge } from "./bridge.mjs";
import { dispatch, HttpError } from "./api.mjs";

const defaultDist = fileURLToPath(new URL("../dist-web/", import.meta.url));
const mime = new Map(Object.entries({
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".json": "application/json", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
}));
const token = () => randomBytes(32).toString("base64url");
const digest = (value) => createHash("sha256").update(value).digest();
const ttl = 8 * 60 * 60 * 1000;

function signedHandle(key, siteId, handle) {
  const signature = createHmac("sha256", key).update(siteId + "\0" + handle).digest("base64url");
  return handle + "." + signature;
}

function verifyHandle(key, { siteId, handle }) {
  if (typeof siteId === "string" && typeof handle === "string" && /^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/i.test(handle)) {
    const id = handle.slice(0, 36);
    if (timingSafeEqual(Buffer.from(handle), Buffer.from(signedHandle(key, siteId, id)))) return id;
  }
  throw new HttpError(410, "这个搜索结果已失效，请重新搜索。");
}

async function jsonBody(req) {
  if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "请以 JSON 格式提交。");
  }
  const limit = 64 * 1024;
  if (Number(req.headers["content-length"]) > limit) throw new HttpError(413, "提交内容过大。");
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new HttpError(413, "提交内容过大。");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch { /* handled below */ }
  throw new HttpError(400, "无效的 JSON 对象。");
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

async function staticFile(pathname, req, res, directory) {
  if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "不支持此请求方式。");
  let relative;
  try { relative = decodeURIComponent(pathname).slice(1) || "index.html"; } catch { throw new HttpError(400, "无效的路径。"); }
  if (relative.includes("\\") || relative.includes(":") || relative.split("/").some((part) => part.startsWith(".") || !part) ||
      /[\x00-\x1f]/.test(relative)) throw new HttpError(404, "文件不存在。");
  const file = path.join(directory, relative);
  const type = mime.get(path.extname(file));
  if (!type) throw new HttpError(404, "文件不存在。");
  try {
    if (!(await stat(file)).isFile()) throw new Error();
    const body = req.method === "HEAD" ? undefined : await readFile(file);
    res.writeHead(200, { "content-type": type });
    res.end(body);
  } catch { throw new HttpError(404, "未找到页面文件，请先构建 Web 界面。"); }
}

export function createWebServer({ password, connect = createBridge(), directory = defaultDist, publicOrigin }) {
  if (typeof password !== "string" || !password.trim()) throw new Error("PTD_ADMIN_PASSWORD is required");
  const passwordDigest = digest(password);
  if (publicOrigin) {
    const origin = new URL(publicOrigin);
    if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password ||
        origin.pathname !== "/" || origin.search || origin.hash) throw new Error("Invalid PTD_PUBLIC_ORIGIN");
    publicOrigin = origin.origin;
  }
  const cookieFlags = "; Path=/; HttpOnly; SameSite=Strict" + (publicOrigin?.startsWith("https://") ? "; Secure" : "");
  const sessions = new Map();
  const failures = new Map();
  function sweep() {
    const now = Date.now();
    for (const [id, session] of sessions) if (session.expires <= now) sessions.delete(id);
    for (const [addr, entry] of failures) if (entry.reset <= now) failures.delete(addr);
  }

  return createServer({ requestTimeout: 30000, headersTimeout: 15000 }, async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("content-security-policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:");
    try {
      const pathname = (req.url || "/").split("?")[0];
      if (!pathname.startsWith("/api/")) return await staticFile(pathname, req, res, directory);
      if (req.method !== "GET" && req.method !== "POST") throw new HttpError(405, "不支持此请求方式。");
      const origin = req.headers.origin;
      if (req.headers["sec-fetch-site"] === "cross-site" || (origin && origin !== (publicOrigin || "http://" + req.headers.host))) {
        throw new HttpError(403, "请求来源无效。");
      }
      const sessionId = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith("ptd_session="))?.slice(12);
      const session = sessions.get(sessionId);
      const authenticated = Boolean(session && session.expires > Date.now());
      const route = req.method + " " + pathname;
      if (route === "GET /api/session") {
        return json(res, 200, authenticated ? { authenticated: true, csrf: session.csrf } : { authenticated: false });
      }
      if (route === "POST /api/login") {
        const ip = req.socket.remoteAddress || "local";
        const body = await jsonBody(req);
        sweep();
        const entry = failures.get(ip) ?? { count: 0, reset: Date.now() + 5 * 60 * 1000 };
        if (entry.count >= 10) throw new HttpError(429, "登录尝试过多，请稍后再试。");
        if (typeof body.password !== "string" || !timingSafeEqual(passwordDigest, digest(body.password))) {
          entry.count++;
          failures.set(ip, entry);
          throw new HttpError(401, "密码不正确。");
        }
        failures.delete(ip);
        if (sessionId) sessions.delete(sessionId);
        if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
        const id = token();
        const csrf = token();
        sessions.set(id, { csrf, downloadKey: randomBytes(32), expires: Date.now() + ttl });
        res.setHeader("set-cookie", `ptd_session=${id}; Max-Age=${ttl / 1000}${cookieFlags}`);
        return json(res, 200, { authenticated: true, csrf });
      }
      if (!authenticated) throw new HttpError(401, "请先登录。");
      if (req.method === "POST" && req.headers["x-csrf-token"] !== session.csrf) throw new HttpError(403, "会话校验失败。");
      const body = req.method === "POST" ? await jsonBody(req) : {};
      if (route === "POST /api/logout") {
        sessions.delete(sessionId);
        res.setHeader("set-cookie", "ptd_session=; Max-Age=0" + cookieFlags);
        return json(res, 200, { authenticated: false });
      }
      if (route === "POST /api/downloaders/send") body.handle = verifyHandle(session.downloadKey, body);
      const result = await dispatch(req.method, pathname, body, connect);
      if (route === "POST /api/search") {
        for (const row of result.results) {
          if (row.downloadHandle) row.downloadHandle = signedHandle(session.downloadKey, row.siteId, row.downloadHandle);
        }
      }
      json(res, 200, result);
    } catch (err) {
      if (res.headersSent || res.destroyed) return;
      if (err instanceof HttpError) return json(res, err.status, { error: err.message });
      if (err instanceof BridgeError) return json(res, 503, { error: err.message });
      json(res, 500, { error: "服务未能完成此请求。" });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const host = process.env.PTD_BIND || "127.0.0.1";
    const port = Number(process.env.PORT || "8080");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
    const service = createWebServer({
      password: process.env.PTD_ADMIN_PASSWORD,
      publicOrigin: process.env.PTD_PUBLIC_ORIGIN,
      connect: createBridge({ instanceId: process.env.PTD_INSTANCE }),
    });
    service.on("error", (err) => { console.error("Web server failed:", err.code); process.exitCode = 1; });
    service.listen(port, host, () => console.log(`PT-depiler Web listening on ${host}:${port}`));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
