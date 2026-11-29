import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import { aesDecryptOpenSsl, md5Hex } from "@ptd/utils/crypto.ts";
import { sendMessage } from "@/messages.ts";
import { createMetadataDefaults } from "@/shared/metadataDefaults.ts";
import { extStorage } from "@/storage.ts";
import { cloudSettings, cookiesForSites, parseCookieHeader } from "./webCookies.ts";
import { restoreWebSites } from "./webBackup.ts";
import { webUserData, webRefreshUserData } from "./webUserData.ts";
import { webDownloaderMethods } from "./webDownloaders.ts";
import { webSearchHistoryMethods } from "./webSearchHistory.ts";
import { webDownloadHistory } from "./webDownloadHistory.ts";
import { webManagedSites, webRemoveSite } from "./webSiteManagement.ts";
import { withSiteMetadataLock } from "../../shared/siteMetadataLock.ts";

const CLOUD_KEY = "ptd_web_cookiecloud";
const MAX_DOWNLOAD = 4 * 1024 * 1024;

function declaredUrls(id: string) {
  if (!Object.hasOwn(siteMetadataIndex, id) || siteMetadataIndex[id].isDead) return [];
  return siteMetadataIndex[id].urls.filter((url) => url.startsWith("https://")).map((url) => new URL(url));
}

function siteId(input: Record<string, unknown>) {
  if (typeof input.siteId !== "string" || !declaredUrls(input.siteId).length) throw new Error("未知或已停用的站点");
  return input.siteId;
}

async function metadata() {
  return { ...createMetadataDefaults(), ...(await extStorage.getItem("metadata")) };
}

async function catalog() {
  return Object.entries(siteMetadataIndex).flatMap(([id, site]) => {
    const hosts = Array.from(new Set(declaredUrls(id).map((url) => url.hostname)));
    return hosts.length ? [{ id, name: site.name, hosts, inputFields: site.inputFields ?? [] }] : [];
  });
}

async function listSites() {
  const { sites } = await metadata();
  return Object.entries(sites).flatMap(([id, site]) => {
    if (!declaredUrls(id).length) return [];
    return [
      {
        id,
        name: site.merge?.name || siteMetadataIndex[id].name,
        offline: !!site.isOffline,
        allowSearch: site.allowSearch ?? !!siteMetadataIndex[id].hasSearch,
        configuredFields: (siteMetadataIndex[id].inputFields ?? [])
          .map((field) => field.name)
          .filter((name) => typeof site.inputSetting?.[name] === "string" && !!site.inputSetting[name].trim()),
      },
    ];
  });
}

async function saveSite(input: Record<string, unknown>) {
  const id = siteId(input);
  const { allowSearch, offline } = input;
  if (typeof allowSearch !== "boolean" || typeof offline !== "boolean") throw new Error("站点开关无效");
  // Use the same defaults as the extension's Add Site dialog.
  const defaults = await sendMessage("getSiteUserConfig", { siteId: id, defaultsOnly: true });
  return withSiteMetadataLock(async () => {
    const state = await metadata();
    if (input.existing !== undefined && typeof input.existing !== "boolean") throw new Error("站点操作无效");
    if (typeof input.existing === "boolean" && input.existing !== Object.hasOwn(state.sites, id)) {
      return { error: "changed" };
    }
    const site = { ...defaults, ...state.sites[id], allowSearch, isOffline: offline };
    const def = siteMetadataIndex[id];
    const fields = def.inputFields ?? [];
    const settings = { ...site.inputSetting };
    if (input.inputSetting !== undefined) {
      const updates = input.inputSetting;
      if (
        !updates ||
        typeof updates !== "object" ||
        Array.isArray(updates) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(updates))
      )
        throw new Error("站点输入字段格式无效");
      for (const [name, value] of Object.entries(updates)) {
        if (
          Object.hasOwn(Object.prototype, name) ||
          name === "prototype" ||
          !fields.some((field) => field.name === name) ||
          typeof value !== "string" ||
          new TextEncoder().encode(value).length > 4096 ||
          /[\u0000-\u001f\u007f-\u009f]/.test(value)
        )
          throw new Error("站点输入字段无效");
        if (value.trim()) settings[name] = value;
      }
    }
    if (
      allowSearch &&
      !offline &&
      fields.some(
        ({ required, name }) =>
          required && !(Object.hasOwn(settings, name) && typeof settings[name] === "string" && settings[name].trim()),
      )
    ) {
      throw new Error("启用搜索前请填写所有必填站点字段");
    }
    site.inputSetting = settings;
    state.sites[id] = site;
    state.siteNameMap[id] = site.merge?.name || def.name;
    for (const url of [...def.urls, ...(def.legacyUrls ?? []), ...(def.trackerUrls ?? [])]) {
      try {
        state.siteHostMap[new URL(url).host] = id;
      } catch {
        /* non-URL tracker definition */
      }
    }
    await extStorage.setItem("metadata", state);
    return { ok: true };
  });
}

async function writeCookies(cookies: chrome.cookies.SetDetails[]) {
  let count = 0;
  // Setting the same (host, path, name) twice replaces it, so a failed batch can be retried.
  for (const cookie of cookies) {
    try {
      if (!(await chrome.cookies.set(cookie))) throw new Error();
    } catch {
      throw new Error(`Cookie 写入失败，已完成 ${count}/${cookies.length} 项`);
    }
    count++;
  }
  return { count };
}

async function importCookies(input: Record<string, unknown>) {
  const id = siteId(input);
  const { sites } = await metadata();
  const site = sites[id];
  if (!site) throw new Error("请先添加站点");
  const urls = declaredUrls(id);
  const selected = site.url ?? site.merge?.urls?.[0] ?? siteMetadataIndex[id].urls[0];
  const origin = new URL(selected).origin;
  const url = urls.find((item) => item.origin === origin);
  if (!url) throw new Error("当前站点地址不在内置 HTTPS 地址列表中");
  return writeCookies(parseCookieHeader(input.cookies, url));
}

async function saveCloud(input: Record<string, unknown>) {
  await chrome.storage.local.set({ [CLOUD_KEY]: cloudSettings(input) });
  return { ok: true };
}

async function readCloud(config: ReturnType<typeof cloudSettings>) {
  const error = "CookieCloud 下载或解密失败，请检查地址、UUID、密码和加密格式";
  try {
    const response = await fetch(new URL("get/" + config.uuid, config.address), {
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0,
      body = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_DOWNLOAD) {
        await reader.cancel();
        throw new Error();
      }
      body += decoder.decode(value, { stream: true });
    }
    const { encrypted } = JSON.parse(body + decoder.decode());
    if (typeof encrypted !== "string") throw new Error();
    const key = md5Hex(config.uuid + "-" + config.password).slice(0, 16);
    return JSON.parse(aesDecryptOpenSsl(encrypted, key)).cookie_data as unknown;
  } catch {
    throw new Error(error);
  }
}

async function syncCloud() {
  const config = (await chrome.storage.local.get(CLOUD_KEY))[CLOUD_KEY];
  if (!config) throw new Error("请先设置 CookieCloud");
  const data = await readCloud(cloudSettings(config as Record<string, unknown>));
  const { sites } = await metadata();
  const hosts = new Map<string, URL>();
  for (const id of Object.keys(sites)) {
    for (const url of declaredUrls(id)) hosts.set(url.hostname, url);
  }
  return writeCookies(cookiesForSites(data, hosts));
}

// These methods are reachable only from an authorized native port. In particular,
// cookie values and cloud passwords never enter the extension messaging/debug logger.
const methods = new Map<string, (input: Record<string, unknown>) => Promise<unknown>>([
  ["webCatalog", catalog],
  ["webSites", listSites],
  ["webManagedSites", webManagedSites],
  ["webRemoveSite", webRemoveSite],
  ["webSaveSite", saveSite],
  ["webImportCookies", importCookies],
  ["webCloudConfig", saveCloud],
  ["webCloudSync", syncCloud],
  ["webRestoreSites", restoreWebSites],
  ["webUserData", webUserData],
  ["webRefreshUserData", webRefreshUserData],
  ...webDownloaderMethods,
  ...webSearchHistoryMethods,
  ["webDownloadHistory", webDownloadHistory],
]);
// Reads wait for pending configuration writes, then independent site requests can run together.
const readMethods = new Set([
  "webCatalog",
  "webSites",
  "webManagedSites",
  "webSearchHistoryList",
  "webUserData",
  "webSearchTorrents",
  "webListDownloaders",
  "webPrepareTorrent",
  "webTorrentChunk",
]);
let writes = Promise.resolve();
export function dispatchWebMethod(method: string, params: unknown): Promise<unknown> | undefined {
  const run = methods.get(method);
  if (!run) return;
  const args = (params && typeof params === "object" && !Array.isArray(params) ? params : {}) as Record<
    string,
    unknown
  >;
  if (readMethods.has(method)) return writes.then(() => run(args));
  const result = writes.then(() => run(args));
  writes = result.then(
    () => {},
    () => {},
  );
  return result;
}

export const webMethodNames = Array.from(methods.keys());
