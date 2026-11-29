import type { IDBPDatabase } from "idb";
import type { IPtdDBSchema, ITorrentDownloadMetadata } from "@/shared/types.ts";
import {
  historyCursor,
  historyId,
  historyLabel,
  historyPageSize,
  historyRemove,
  historyTime,
} from "../../../../web-server/download-history.mjs";
import { onlyKeys, uuid, validId } from "../../../../web-server/downloader-model.mjs";

type WebRow = IPtdDBSchema["web_download_history"]["value"];
type Db = IDBPDatabase<IPtdDBSchema>;
type Data = Record<string, unknown>;
type Cursor = { id: string; time: number };
const tables = ["download_history", "web_download_history"] as const;
function key(id: string) {
  return id.startsWith("n:") ? Number(id.slice(2)) : id.slice(2);
}
function asRow(data: WebRow | ITorrentDownloadMetadata, legacy: boolean) {
  const native = data as ITorrentDownloadMetadata;
  const web = data as WebRow;
  const nativeStatus = ["pending", "downloading", "completed", "failed"].includes(native.downloadStatus)
    ? native.downloadStatus
    : "unknown";
  return {
    id: (legacy ? "n:" : "w:") + data.id,
    time: data.downloadAt,
    siteId: validId(data.siteId) ? data.siteId : "",
    downloaderId: validId(data.downloaderId) ? data.downloaderId : "",
    title: historyLabel(data.title ?? native.torrent?.title, 256, "未命名种子"),
    downloaderName: legacy ? "" : historyLabel(web.downloaderName, 80),
    status: legacy ? nativeStatus : web.status,
  };
}

// Both indexes order by timestamp and primary key. IndexedDB orders strings and
// numbers consistently, including ties between a Web row and a legacy row.
export async function listDownloadHistory(db: Db, cursor?: Cursor) {
  if (cursor !== undefined && !historyCursor(cursor)) throw new Error();
  const range = cursor ? IDBKeyRange.upperBound([cursor.time, key(cursor.id)], true) : undefined;
  const tx = db.transaction([...tables]);
  const pages = await Promise.all(
    tables.map(async (table) => {
      const found = [];
      let cur = await tx.objectStore(table).index("byTime").openCursor(range, "prev");
      while (cur && found.length <= historyPageSize) {
        const data = cur.value;
        const rowId = (table === "download_history" ? "n:" : "w:") + data.id;
        if (historyTime(data.downloadAt) && historyId(rowId)) found.push(asRow(data, table === "download_history"));
        cur = await cur.continue();
      }
      return found;
    }),
  );
  await tx.done;
  const joined = pages.flat().sort((a, b) => indexedDB.cmp([b.time, key(b.id)], [a.time, key(a.id)]));
  const items = joined.slice(0, historyPageSize);
  const last = items.at(-1);
  return { items, next: joined.length > historyPageSize && last ? { time: last.time, id: last.id } : null };
}

export async function removeDownloadHistory(db: Db, input: Data) {
  const removal = historyRemove(input);
  const tx = db.transaction([...tables], "readwrite");
  let count = 0;
  if (removal.all) {
    for (const table of tables) {
      const store = tx.objectStore(table);
      count += await store.count();
      await store.clear();
    }
  } else {
    for (const id of removal.ids!) {
      const value = key(id);
      const store = tx.objectStore(typeof value === "number" ? "download_history" : "web_download_history");
      if ((await store.count(value)) === 0) continue;
      await store.delete(value);
      count++;
    }
  }
  await tx.done;
  return { count };
}

// Reserve one send in a single transaction. A crash leaves an explicit
// unconfirmed entry. A completed/uncertain delivery is never automatically retried.
export async function beginDownloadHistory(db: Db, data: Data) {
  if (
    !onlyKeys(data, ["siteId", "downloaderId", "downloaderName", "title", "operation"]) ||
    !validId(data.siteId) ||
    !validId(data.downloaderId) ||
    typeof data.operation !== "string" ||
    !/^[a-f0-9]{64}$/.test(data.operation)
  )
    throw new Error();
  const tx = db.transaction("web_download_history", "readwrite");
  const previous = await tx.store.index("byOperation").get(data.operation);
  if (previous) {
    await tx.done;
    return { previous: previous.status === "sent" || previous.status === "duplicate" ? "sent" : "unknown" };
  }
  const id = crypto.randomUUID();
  await tx.store.add({
    id,
    downloadAt: Date.now(),
    siteId: String(data.siteId),
    downloaderId: String(data.downloaderId),
    downloaderName: historyLabel(data.downloaderName, 80),
    title: historyLabel(data.title, 256, "未命名种子"),
    operation: data.operation,
    status: "unknown",
  });
  await tx.done;
  return { receipt: id };
}

export async function finishDownloadHistory(db: Db, receipt: string, status: WebRow["status"]) {
  if (!uuid(receipt) || !["sent", "duplicate", "failed", "unknown"].includes(status)) throw new Error();
  const tx = db.transaction("web_download_history", "readwrite");
  const row = await tx.store.get(receipt);
  if (row && row.status === "unknown") {
    row.status = status;
    if (status === "failed") delete row.operation;
    await tx.store.put(row);
  }
  // An entry removed while its client was replying stays deleted.
  await tx.done;
  return { ok: true };
}

export async function runHistoryAction(db: Db, action: string, data: Data) {
  switch (action) {
    case "begin":
      return beginDownloadHistory(db, data);
    case "finish":
      return finishDownloadHistory(db, data.receipt as string, data.status as WebRow["status"]);
    case "list":
      return listDownloadHistory(db, data.cursor as Cursor | undefined);
    case "remove":
      return removeDownloadHistory(db, data);
    default:
      throw new Error();
  }
}
