import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import { sendMessage } from "@/messages.ts";
import { createMetadataDefaults } from "@/shared/metadataDefaults.ts";
import { extStorage } from "@/storage.ts";
import { withSiteMetadataLock } from "../../shared/siteMetadataLock.ts";
import { setupOffscreenDocument } from "./offscreen.ts";
import { reserveDownloadHistory } from "./webDownloadHistory.ts";
import {
  chunkBytes,
  cleanText,
  configEdit,
  maxTorrentBytes,
  onlyKeys,
  publicClient,
  uuid,
  validId,
} from "../../../../web-server/downloader-model.mjs";
import { SearchHandles, resultLimit } from "../../../../web-server/torrent-scope.mjs";

type Input = Record<string, unknown>;
const handles = new SearchHandles();
const transfers = new Map<string, { encoded: string; until: number }>();
const lastDownload = new Map<string, number>();
let pending = 0;

async function metadata() {
  return { ...createMetadataDefaults(), ...(await extStorage.getItem("metadata")) };
}

async function eligible(id: string) {
  if (!validId(id) || !Object.hasOwn(siteMetadataIndex, id)) return;
  const def = siteMetadataIndex[id];
  const site = (await metadata()).sites[id];
  if (def.isDead || !site || site.isOffline || !(site.allowSearch ?? def.hasSearch)) return;
  const urls = def.urls.filter((u) => u.startsWith("https://"));
  if (urls.length) return { site, urls };
  return undefined;
}

async function search(input: Input) {
  const id = input.siteId as string;
  if (!onlyKeys(input, ["siteId", "keyword"]) || !cleanText(input.keyword, 256)) throw new Error("搜索参数无效");
  const allowed = await eligible(id);
  if (!allowed) throw new Error("站点未启用搜索");
  const result = await sendMessage("getSiteSearchResult", { siteId: id, keyword: input.keyword as string });
  return {
    status: result.status,
    data: handles.project(id, allowed.urls, result.data),
    truncated: result.data.length > resultLimit,
  };
}

async function list() {
  return Object.values((await metadata()).downloaders).flatMap((config) => {
    try {
      return [publicClient(config)];
    } catch {
      return [];
    }
  });
}

async function save(input: Input) {
  const { clearCredentials, autoStart, ...edit } = configEdit(input);
  return withSiteMetadataLock(async () => {
    const state = await metadata();
    const existing = edit.id ? state.downloaders[edit.id] : undefined;
    if (edit.id && (!existing || !["qBittorrent", "Transmission"].includes(existing.type))) return { error: "missing" };
    if (!existing && Object.keys(state.downloaders).length >= 100) return { error: "limit" };
    if (
      !clearCredentials &&
      existing &&
      (publicClient(existing).address !== edit.address || existing.type !== edit.type) &&
      ((existing.username && !edit.username) || (existing.password && !edit.password))
    )
      return { error: "credentials" };
    const id = existing?.id ?? crypto.randomUUID();
    state.downloaders[id] = {
      sortIndex: 100,
      ...existing,
      ...(clearCredentials ? { username: "", password: "" } : {}),
      ...edit,
      feature: { ...existing?.feature, DefaultAutoStart: autoStart ?? existing?.feature?.DefaultAutoStart ?? true },
      id,
    };
    await extStorage.setItem("metadata", state);
    return { id };
  });
}

async function prepare(input: Input) {
  const id = input.siteId as string;
  const downloaderId = input.downloaderId as string;
  if (
    !onlyKeys(input, ["siteId", "handle", "downloaderId"]) ||
    !validId(id) ||
    !validId(downloaderId) ||
    !uuid(input.handle)
  )
    return { error: "expired" };
  const torrent = handles.get(id, input.handle);
  if (!torrent) return { error: "expired" };
  const allowed = await eligible(id);
  if (!allowed) return { error: "site" };
  const config = (await metadata()).downloaders[downloaderId];
  if (!config || !config.enabled || config.excludedSites?.includes(id)) return { error: "client" };
  const limit = Number(allowed.site.uploadSpeedLimit ?? 0);
  if (!Number.isFinite(limit) || limit < 0 || (limit > 0 && config.type === "Transmission")) return { error: "limit" };
  let client;
  try {
    client = {
      ...publicClient(config),
      username: config.username || "",
      password: config.password || "",
      uploadSpeedLimit: limit,
    };
  } catch {
    return { error: "client" };
  }
  const interval =
    allowed.site.downloadInterval ??
    (await sendMessage("getSiteUserConfig", { siteId: id, flush: true })).downloadInterval ??
    0;
  const now = Date.now();
  for (const [key, item] of transfers) if (item.until <= now) transfers.delete(key);
  if (pending + transfers.size >= 4) return { error: "busy" };
  if ((lastDownload.get(id) ?? 0) > now) return { error: "interval" };
  lastDownload.set(id, now + Math.max(0, Number(interval) || 0) * 1000);
  pending++;
  let receipt: string | undefined;
  let historyUnavailable = false;
  try {
    try {
      const reserved = await reserveDownloadHistory(
        id,
        input.handle as string,
        downloaderId,
        client.name,
        torrent.title,
      );
      if (reserved.previous) return { previous: reserved.previous };
      receipt = reserved.receipt;
    } catch {
      historyUnavailable = true;
    }
    await setupOffscreenDocument();
    const file = await chrome.runtime.sendMessage({ type: "web-torrent-file", torrent });
    if (
      !file ||
      !Number.isSafeInteger(file.size) ||
      file.size < 1 ||
      file.size > maxTorrentBytes ||
      typeof file.encoded !== "string" ||
      file.encoded.length !== Math.ceil(file.size / 3) * 4
    )
      return { error: "file", receipt };
    const transfer = crypto.randomUUID();
    transfers.set(transfer, { encoded: file.encoded, until: Date.now() + 90000 });
    return { transfer, size: file.size, client, receipt, historyUnavailable };
  } catch {
    return { error: "file", receipt };
  } finally {
    pending--;
  }
}

async function chunk(input: Input) {
  const transfer = input.transfer as string;
  const index = input.index as number;
  if (!onlyKeys(input, ["transfer", "index"]) || !uuid(transfer) || !Number.isSafeInteger(index) || index < 0)
    return {};
  const item = transfers.get(transfer);
  if (!item || item.until <= Date.now()) {
    transfers.delete(transfer);
    return {};
  }
  const width = (chunkBytes / 3) * 4;
  if (index * width >= item.encoded.length) return {};
  const data = item.encoded.slice(index * width, (index + 1) * width);
  if ((index + 1) * width >= item.encoded.length) transfers.delete(transfer);
  return { data };
}

export const webDownloaderMethods: [string, (input: Input) => Promise<unknown>][] = [
  ["webSearchTorrents", search],
  ["webListDownloaders", list],
  ["webSaveDownloader", save],
  ["webPrepareTorrent", prepare],
  ["webTorrentChunk", chunk],
];
