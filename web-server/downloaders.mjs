import { HttpError } from "./http-error.mjs";
import {
  chunkBytes,
  clientAddress,
  cleanText,
  configEdit,
  maxTorrentBytes,
  onlyKeys,
  publicClient,
  uuid,
  validId,
} from "./downloader-model.mjs";

const prepareErrors = {
  expired: [410, "这个搜索结果已过期，请重新搜索。"],
  site: [409, "站点已停用或关闭搜索。"],
  client: [409, "下载器已停用或未允许此站点。"],
  file: [422, "未能取得有效的种子文件，请检查站点登录状态与下载权限。"],
  interval: [429, "尚未达到站点的下载间隔，请稍后再试。"],
  busy: [429, "正在处理其他种子，请稍后再试。"],
  limit: [409, "站点设有上传限速，请使用 qBittorrent 或浏览器扩展发送。"],
};
const invalid = () => new HttpError(400, "下载器参数无效。");
const rejected = () => new HttpError(502, "下载器拒绝了请求，请检查连接地址、凭据和写入权限。");
const uncertain = () => new HttpError(504, "未收到下载器的明确确认，请先查看下载器任务列表。");
const attempts = new Map();

function checkAddResponse(response) {
  // A gateway or downstream error may occur after the client accepted the task.
  if (response.status === 408 || response.status >= 500) throw uncertain();
  if (!response.ok) throw rejected();
}

async function responseText(res) {
  if (!res.body) return "";
  const data = [];
  let count = 0;
  for await (const chunk of res.body) {
    count += chunk.length;
    if (count > 65536) throw new Error();
    data.push(chunk);
  }
  return Buffer.concat(data).toString("utf8");
}

export async function sendMetainfo(config, bytes, request = fetch) {
  const address = clientAddress(config.address);
  const signal = AbortSignal.timeout(20000);
  const post = (url, headers, body) =>
    request(url, { method: "POST", headers, body, redirect: "error", credentials: "omit", signal });
  const { username = "", password = "" } = config;
  if (config.type === "qBittorrent") {
    const headers = { Origin: new URL(address).origin, Referer: address + "/" };
    if (!username && password.startsWith("qbt_")) {
      headers.Authorization = "Bearer " + password;
    } else if (username || password) {
      try {
        const login = await post(address + "/api/v2/auth/login", headers, new URLSearchParams({ username, password }));
        const sid = login.headers
          .getSetCookie()
          .map((cookie) => /^((?:SID|QBT_SID_\d{1,5})=[a-zA-Z0-9._~+/=-]{1,512})(?:;|$)/.exec(cookie)?.[1])
          .find(Boolean);
        const reply = (await responseText(login)).trim();
        if (!login.ok || (reply !== "Ok." && !(login.status === 204 && !reply)) || !sid) throw rejected();
        headers.Cookie = sid;
      } catch {
        throw rejected();
      }
    }
    const form = new FormData();
    form.set("torrents", new Blob([bytes], { type: "application/x-bittorrent" }), "download.torrent");
    if (config.autoStart === false) {
      form.set("paused", "true");
      form.set("stopped", "true");
    }
    if (config.uploadSpeedLimit > 0)
      form.set("upLimit", String(Math.max(1, Math.floor(config.uploadSpeedLimit * 1024 * 1024))));
    const res = await post(address + "/api/v2/torrents/add", headers, form);
    checkAddResponse(res);
    const text = (await responseText(res)).trim();
    if (text === "Ok.") return { ok: true, duplicate: false };
    if (text === "Fails.") throw rejected();
    const data = JSON.parse(text);
    if (data?.success_count === 1 && (data.failure_count ?? 0) === 0) return { ok: true, duplicate: false };
    if (data?.failure_count > 0) throw rejected();
    throw uncertain();
  }
  if (config.type !== "Transmission") throw invalid();
  const endpoint = /\/rpc$/.test(address) ? address : address + "/transmission/rpc";
  const headers = { "Content-Type": "application/json" };
  if (username || password)
    headers.Authorization = "Basic " + Buffer.from(username + ":" + password).toString("base64");
  if (config.uploadSpeedLimit > 0) throw new HttpError(...prepareErrors.limit);
  const body = JSON.stringify({
    method: "torrent-add",
    arguments: { metainfo: bytes.toString("base64"), ...(config.autoStart === false ? { paused: true } : {}) },
  });
  let res = await post(endpoint, headers, body);
  // A 409 is a rejected CSRF challenge. Retrying only this response cannot add twice.
  if (res.status === 409) {
    const token = res.headers.get("x-transmission-session-id");
    await res.body?.cancel();
    if (!cleanText(token, 512)) throw rejected();
    headers["X-Transmission-Session-Id"] = token;
    res = await post(endpoint, headers, body);
  }
  checkAddResponse(res);
  const payload = JSON.parse(await responseText(res));
  if (payload?.result !== "success") throw rejected();
  for (const key of ["torrent-added", "torrent-duplicate"]) {
    const id = payload.arguments?.[key]?.id;
    if (Number.isInteger(id) && id >= 0) return { ok: true, duplicate: key === "torrent-duplicate" };
  }
  throw uncertain();
}

async function readMetainfo(call, file) {
  if (!uuid(file.transfer) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > maxTorrentBytes)
    throw new HttpError(502, "扩展返回的种子大小无效。");
  const bytes = Buffer.alloc(file.size);
  for (let offset = 0, index = 0; offset < bytes.length; offset += chunkBytes, index++) {
    const { data } = await call("webTorrentChunk", { transfer: file.transfer, index });
    const length = Math.min(chunkBytes, bytes.length - offset);
    if (
      typeof data !== "string" ||
      data.length !== 4 * Math.ceil(length / 3) ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(data) ||
      bytes.write(data, offset, length, "base64") !== length
    )
      throw new HttpError(502, "读取种子文件失败，请重新搜索。");
  }
  return bytes;
}

async function send(call, body) {
  if (
    !onlyKeys(body, ["siteId", "handle", "downloaderId"]) ||
    !validId(body.siteId) ||
    !uuid(body.handle) ||
    !validId(body.downloaderId)
  )
    throw invalid();
  const key = [body.siteId, body.handle, body.downloaderId].join(".");
  const now = Date.now();
  for (const [id, item] of attempts) if (item.expires <= now) attempts.delete(id);
  const existing = attempts.get(key);
  if (existing?.sent) return { ok: true, duplicate: true };
  if (existing?.uncertain) throw uncertain();
  if (existing || attempts.size >= 2048) throw new HttpError(429, "正在处理发送请求，请稍后再试。");
  const attempt = { expires: now + 10 * 60000 };
  attempts.set(key, attempt);
  let receipt;
  let outcome = "failed";
  let confirmed;
  try {
    const file = await call("webPrepareTorrent", body);
    if (file?.previous === "sent") {
      attempt.sent = true;
      return { ok: true, duplicate: true };
    }
    if (file?.previous === "unknown") {
      attempt.uncertain = true;
      throw uncertain();
    }
    if (uuid(file?.receipt)) receipt = file.receipt;
    if (Object.hasOwn(prepareErrors, file?.error)) throw new HttpError(...prepareErrors[file.error]);
    const client = file?.client;
    if (
      !client ||
      publicClient(client).id !== body.downloaderId ||
      client.enabled !== true ||
      (client.username && !cleanText(client.username, 256)) ||
      (client.password && !cleanText(client.password, 1024))
    )
      throw new HttpError(502, "扩展返回的下载器配置无效。");
    const bytes = await readMetainfo(call, file);
    try {
      const result = await sendMetainfo(client, bytes);
      attempt.sent = true;
      outcome = result.duplicate ? "duplicate" : "sent";
      confirmed = result;
      if (file.historyUnavailable) confirmed.historySaved = false;
      return result;
    } catch (error) {
      if (error instanceof HttpError && error.status !== 504) throw error;
      attempt.uncertain = true;
      outcome = "unknown";
      throw uncertain();
    }
  } finally {
    if (receipt) {
      try {
        const saved = await call("webDownloadHistory", { action: "finish", receipt, status: outcome });
        if (!saved?.ok) throw new Error();
      } catch {
        // The downloader has already acted. Recording its receipt cannot change the delivery outcome.
        if (confirmed) confirmed.historySaved = false;
      }
    }
    if (!attempt.sent && !attempt.uncertain) attempts.delete(key);
  }
}

export async function dispatchDownloader(route, body, connect) {
  switch (route) {
    case "GET /api/downloaders": {
      const rows = await (await connect())("webListDownloaders");
      if (!Array.isArray(rows)) throw new HttpError(502, "无法读取下载器列表。");
      return rows.map(publicClient);
    }
    case "POST /api/downloaders": {
      let edit;
      try {
        edit = configEdit(body);
      } catch {
        throw invalid();
      }
      const saved = await (await connect())("webSaveDownloader", edit);
      if (saved?.error === "credentials") throw new HttpError(400, "更改下载器地址或类型时，请重新填写已保存的凭据。");
      if (!validId(saved?.id)) throw new HttpError(409, "下载器配置未保存，请刷新后重试。");
      return { ok: true, id: saved.id };
    }
    case "POST /api/downloaders/send":
      return send(await connect(), body);
    default:
      throw new HttpError(404, "接口不存在。");
  }
}
