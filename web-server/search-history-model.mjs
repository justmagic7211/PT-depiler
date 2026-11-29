import { cleanText, onlyKeys, uuid, validId } from "./downloader-model.mjs";

export const maxSearchHistory = 100;
const maxBytes = 512 * 1024; // Keep the list within one native-host frame, including UTF-8 keywords.
const encoder = new TextEncoder();
const privateQuery =
  /:\/\/|magnet:\?|\b(?:cookie|authorization|passkey|api[-_]?key|access[-_]?token|rss[-_]?key|token|password)\s*[:=]|\bbearer\s+\S/i;

/** @returns {{keyword:string, siteIds:string[] | null} | null} */
export function historyQuery(keyword, siteIds) {
  if (!cleanText(keyword, 256) || privateQuery.test(keyword)) return null;
  if (
    siteIds !== null &&
    (!Array.isArray(siteIds) || !siteIds.length || siteIds.length > 512 || !siteIds.every(validId))
  )
    return null;
  return { keyword: keyword.trim(), siteIds: siteIds === null ? null : [...new Set(siteIds)].sort() };
}

/** Validate stored / bridge data and return only the four fields the Web may display. */
export function publicHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const rows = [];
  const ids = new Set();
  let size = 2;
  for (const item of raw) {
    if (
      !uuid(item?.id) ||
      ids.has(item.id) ||
      !Number.isSafeInteger(item.updatedAt) ||
      item.updatedAt <= 0 ||
      item.updatedAt > 8.64e15
    )
      continue;
    const query = historyQuery(item.keyword, item.siteIds);
    if (!query) continue;
    const row = { id: item.id, ...query, updatedAt: item.updatedAt };
    size += encoder.encode(JSON.stringify(row)).byteLength + 1;
    if (size > maxBytes) break;
    ids.add(row.id);
    rows.push(row);
    if (rows.length === maxSearchHistory) break;
  }
  return rows;
}

export function validHistoryRemoval(body) {
  if (onlyKeys(body, ["clear"]) && body.clear === true) return true;
  return (
    onlyKeys(body, ["ids"]) &&
    Array.isArray(body.ids) &&
    body.ids.length > 0 &&
    body.ids.length <= maxSearchHistory &&
    body.ids.every(uuid)
  );
}
