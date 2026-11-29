import { HttpError } from "./http-error.mjs";
import { onlyKeys, uuid, validId } from "./downloader-model.mjs";

export const downloadStatuses = ["pending", "downloading", "completed", "failed", "sent", "duplicate", "unknown"];
const pageSize = 50;
export const historyPageSize = pageSize;
const invalid = () => new HttpError(400, "下载历史参数无效。");
export function historyId(id) {
  if (typeof id !== "string") return false;
  if (id.startsWith("w:")) return uuid(id.slice(2));
  return /^n:[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id.slice(2)));
}
export function historyTime(time) {
  return Number.isSafeInteger(time) && time >= 0 && time <= 8640000000000000;
}
export function historyCursor(value) {
  return onlyKeys(value, ["id", "time"]) && historyId(value.id) && historyTime(value.time);
}
export function historyLabel(value, limit, fallback = "") {
  if (typeof value !== "string") return fallback;
  if (
    /\b(?:passkey|api[_-]?key|rss[_-]?key|access[_-]?token|token|authorization|cookie|password)\s*[:=]|\bbearer\s+\S/i.test(
      value,
    )
  )
    return fallback;
  return (
    value
      .replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ")
      .replace(/(?:https?|magnet):[^\s<>"']+/gi, "[链接已隐藏]")
      .trim()
      .slice(0, limit) || fallback
  );
}
export function historyRemove(body) {
  if (onlyKeys(body, ["all"]) && body.all === true) return { all: true };
  if (
    !onlyKeys(body, ["ids"]) ||
    !Array.isArray(body.ids) ||
    !body.ids.length ||
    body.ids.length > 100 ||
    !body.ids.every(historyId)
  )
    throw invalid();
  return { ids: [...new Set(body.ids)] };
}
function row(raw) {
  if (!raw || !historyId(raw.id) || !historyTime(raw.time) || !downloadStatuses.includes(raw.status))
    throw new HttpError(502, "扩展返回的下载历史无效。");
  return {
    id: raw.id,
    time: raw.time,
    siteId: validId(raw.siteId) ? raw.siteId : "",
    downloaderId: validId(raw.downloaderId) ? raw.downloaderId : "",
    downloaderName: historyLabel(raw.downloaderName, 80),
    title: historyLabel(raw.title, 256, "未命名种子"),
    status: raw.status,
  };
}
export async function dispatchDownloadHistory(route, body, connect) {
  let action;
  if (route === "GET /api/history/download") action = { action: "list" };
  else if (route === "POST /api/history/download/page") {
    if (!onlyKeys(body, ["cursor"]) || !historyCursor(body.cursor)) throw invalid();
    action = { action: "list", cursor: body.cursor };
  } else if (route === "POST /api/history/download/remove") action = { action: "remove", ...historyRemove(body) };
  else if (route === "POST /api/history/download/setting") {
    if (!onlyKeys(body, ["enabled"]) || typeof body.enabled !== "boolean") throw invalid();
    action = { action: "setting", enabled: body.enabled };
  } else throw new HttpError(404, "接口不存在。");
  const result = await (await connect())("webDownloadHistory", action);
  if (
    action.action === "list" &&
    typeof result?.enabled === "boolean" &&
    Array.isArray(result.items) &&
    result.items.length <= pageSize &&
    (result.next === null || historyCursor(result.next))
  ) {
    return {
      enabled: result.enabled,
      items: result.items.map(row),
      next: result.next ? { time: result.next.time, id: result.next.id } : null,
    };
  }
  if (action.action === "remove" && Number.isSafeInteger(result?.count) && result.count >= 0)
    return { count: result.count };
  if (action.action === "setting" && result?.enabled === action.enabled) return { enabled: result.enabled };
  throw new HttpError(502, "扩展未能确认下载历史操作。");
}
