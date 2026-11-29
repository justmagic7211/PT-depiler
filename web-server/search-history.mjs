import { HttpError } from "./http-error.mjs";
import { BridgeError } from "./bridge.mjs";
import { historyQuery, publicHistory, validHistoryRemoval } from "./search-history-model.mjs";

// Called once for a validated aggregate request with at least one eligible site.
export async function recordSearchHistory(call, keyword, siteIds) {
  const query = historyQuery(keyword, siteIds);
  if (!query) return;
  try {
    await call("webSearchHistoryRecord", query);
  } catch {
    // An unavailable history store must not prevent searches against configured sites.
  }
}

export async function dispatchSearchHistory(route, body, connect) {
  if (route === "GET /api/history/search") {
    const list = await (await connect())("webSearchHistoryList");
    if (!Array.isArray(list)) throw new BridgeError("无法读取搜索历史。");
    return { items: publicHistory(list) };
  }
  if (route !== "POST /api/history/search/remove") throw new HttpError(404, "接口不存在。");
  if (!validHistoryRemoval(body)) throw new HttpError(400, "请选择要删除的搜索记录，或确认清空。");
  const result = await (await connect())("webSearchHistoryRemove", body);
  if (result?.ok !== true) throw new BridgeError("未能删除搜索记录，请重试。");
  return { ok: true };
}
