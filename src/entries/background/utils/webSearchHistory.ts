import { historyQuery, publicHistory, validHistoryRemoval } from "../../../../web-server/search-history-model.mjs";
import { onlyKeys } from "../../../../web-server/downloader-model.mjs";

const key = "ptd_web_search_history_v1";
type Input = Record<string, unknown>;

async function list() {
  return publicHistory((await chrome.storage.local.get(key))[key]);
}

async function record(input: Input) {
  if (!onlyKeys(input, ["keyword", "siteIds"])) throw new Error("搜索历史参数无效。");
  const query = historyQuery(input.keyword, input.siteIds);
  if (!query) return { ok: false };
  const rows = await list();
  // IDs are stable when the same keyword and site set moves back to the top.
  const scope = JSON.stringify(query.siteIds);
  const match = rows.find((item) => item.keyword === query.keyword && JSON.stringify(item.siteIds) === scope);
  const next = { id: match?.id ?? crypto.randomUUID(), ...query, updatedAt: Date.now() };
  await chrome.storage.local.set({ [key]: publicHistory([next, ...rows.filter((item) => item.id !== next.id)]) });
  return { ok: true };
}

async function remove(input: Input) {
  if (!validHistoryRemoval(input)) throw new Error("删除参数无效。");
  if (input.clear === true) {
    await chrome.storage.local.remove(key);
  } else {
    const ids = new Set(input.ids as string[]);
    await chrome.storage.local.set({ [key]: (await list()).filter((item) => !ids.has(item.id)) });
  }
  return { ok: true };
}

// webBridge serializes record/remove with other profile writes.
export const webSearchHistoryMethods: [string, (input: Input) => Promise<unknown>][] = [
  ["webSearchHistoryList", list],
  ["webSearchHistoryRecord", record],
  ["webSearchHistoryRemove", remove],
];
