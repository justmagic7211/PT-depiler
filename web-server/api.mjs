import { BridgeError } from "./bridge.mjs";
import { userData } from "./user-data.mjs";
import { dispatchBackup } from "./backup.mjs";
import { dispatchDownloader } from "./downloaders.mjs";
import { dispatchDownloadHistory } from "./download-history.mjs";
import { dispatchSearchHistory, recordSearchHistory } from "./search-history.mjs";
import { dispatchSiteManagement } from "./site-management.mjs";
import { HttpError } from "./http-error.mjs";
export { HttpError };

const invalid = () => new HttpError(400, "请求参数无效。");
const isId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const isFieldName = (key) => isId(key) && key !== "prototype" && !Object.hasOwn(Object.prototype, key);

function requiredText(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw invalid();
  }
  return value;
}

function catalogRows(raw) {
  if (!Array.isArray(raw)) throw new BridgeError("站点目录响应无效。");
  return raw.filter((site) => site && isId(site.id)).map(({ id, name, hosts, inputFields }) => ({
    id, name: typeof name === "string" ? name : id,
    hosts: Array.isArray(hosts) ? hosts.filter((h) => typeof h === "string" && /^[a-z0-9.-]+$/i.test(h)) : [],
    inputFields: Array.isArray(inputFields) ? inputFields.filter((field) => isFieldName(field?.name)).map((field) => ({
      name: field.name, label: typeof field.label === "string" ? field.label : field.name,
      hint: typeof field.hint === "string" ? field.hint : "", required: field.required === true,
    })) : [],
  }));
}

function siteRows(raw, catalog = []) {
  if (!Array.isArray(raw)) throw new BridgeError("站点列表响应无效。");
  const declared = new Map(catalog.map(({ id, inputFields }) => [id, new Set(inputFields.map((field) => field.name))]));
  return raw.filter((site) => site && isId(site.id)).map(({ id, name, offline, allowSearch, configuredFields }) => ({
    id, name: typeof name === "string" ? name : id, offline: offline === true, allowSearch: allowSearch === true,
    configuredFields: Array.isArray(configuredFields)
      ? [...new Set(configuredFields.filter((key) => declared.get(id)?.has(key)))] : [],
  }));
}

function credentialEdits(input, site) {
  if (!site || !input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const declared = new Set(site.inputFields.map((field) => field.name));
  const edits = Object.create(null);
  for (const [name, value] of Object.entries(input)) {
    if (!declared.has(name) || typeof value !== "string" || !value.trim() ||
        Buffer.byteLength(value, "utf8") > 4096 || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw invalid();
    edits[name] = value;
  }
  return edits;
}

// Keep only known detail URL shapes with numeric IDs. Other URLs may contain passkeys in the
// path or query, including when a definition accidentally writes the download link to 'url'.
function detailLink(raw, hosts) {
  let url;
  try { url = new URL(raw); } catch { return ""; }
  if (!["http:", "https:"].includes(url.protocol) || !hosts.includes(url.hostname) ||
      url.username || url.password || url.port) return "";
  if (/^\/(details|torrents)\.php$/.test(url.pathname)) {
    const id = url.searchParams.get("id");
    if (/^\d{1,20}$/.test(id ?? "")) return url.origin + url.pathname + "?id=" + id;
  }
  if (/^\/(torrents|detail)\/\d{1,20}\/?$/.test(url.pathname)) return url.origin + url.pathname;
  return "";
}

// EResultParseStatus is a numeric enum in the extension.
const parseStatuses = ["unknownError", "waiting", "working", "success", "parseError", "passParse",
  "CFBlocked", "needLogin", "noResults", "noUserInput"];

async function search(call, body) {
  const keyword = requiredText(body.keyword, 256).trim();
  if (body.siteIds !== undefined && (!Array.isArray(body.siteIds) || !body.siteIds.every(isId))) throw invalid();
  const configured = siteRows(await call("webSites"));
  const eligible = configured.filter((site) => !site.offline && site.allowSearch).map((site) => site.id);
  const requested = body.siteIds === undefined ? eligible : [...new Set(body.siteIds)];
  if (requested.some((id) => !eligible.includes(id))) throw new HttpError(400, "所选站点未启用搜索。");
  if (requested.length) await recordSearchHistory(call, keyword, body.siteIds === undefined ? null : requested);
  const catalog = catalogRows(await call("webCatalog"));
  const hostMap = new Map(catalog.map(({ id, hosts }) => [id, hosts]));
  const results = [];
  const sites = [];
  // Limit concurrent searches to avoid bursts against trackers and the browser.
  for (let start = 0; start < requested.length; start += 4) {
    const group = await Promise.all(requested.slice(start, start + 4).map(async (siteId) => {
      try {
        const response = await call("webSearchTorrents", { siteId, keyword });
        const rawStatus = response?.status;
        const status = Number.isInteger(rawStatus) ? parseStatuses[rawStatus]
          : parseStatuses.includes(rawStatus) ? rawStatus : undefined;
        const rows = Array.isArray(response?.data) ? response.data.filter((item) => typeof item?.title === "string") : [];
        const items = rows.map((item) => ({
          siteId, id: ["number", "string"].includes(typeof item.id) ? item.id : "",
          title: item.title, size: Number.isFinite(item.size) ? item.size : null,
          seeders: Number.isFinite(item.seeders) ? item.seeders : null,
          leechers: Number.isFinite(item.leechers) ? item.leechers : null,
          detailUrl: detailLink(item.url, hostMap.get(siteId) ?? []),
          ...(typeof item.downloadHandle === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.downloadHandle)
            ? { downloadHandle: item.downloadHandle } : {}),
        }));
        return { siteId, status: status ?? "unknownError", items, truncated: response?.truncated === true };
      } catch {
        return { siteId, status: "bridgeError", items: [] };
      }
    }));
    for (const { siteId, status, items, truncated } of group) {
      sites.push({ siteId, status, count: items.length, ...(truncated ? { truncated: true } : {}) });
      for (const item of items) results.push(item);
    }
  }
  return { sites, results };
}

function countResult(value) {
  const count = typeof value === "number" ? value : value?.count;
  if (!Number.isSafeInteger(count) || count < 0) throw new BridgeError("导入数量响应无效。");
  return { count };
}

export async function dispatch(method, pathname, body, connect) {
  const route = method + " " + pathname;
  if (route === "GET /api/status") {
    try {
      const call = await connect();
      siteRows(await call("webSites"));
      return { connected: true, message: "扩展已连接" };
    } catch (err) {
      return { connected: false, message: err instanceof BridgeError ? err.message : "扩展未连接" };
    }
  }
  switch (route) {
    case "GET /api/history/search":
    case "POST /api/history/search/remove": return dispatchSearchHistory(route, body, connect);
    case "GET /api/history/download":
    case "POST /api/history/download/page":
    case "POST /api/history/download/remove":
    case "POST /api/history/download/setting": return dispatchDownloadHistory(route, body, connect);
    case "GET /api/sites/manage":
    case "POST /api/sites/remove": return dispatchSiteManagement(method, pathname, body, connect);
    case "GET /api/user-data": return userData(await connect());
    case "POST /api/user-data/refresh": return userData(await connect(), body);
    case "GET /api/backup":
    case "POST /api/backup/preview":
    case "POST /api/backup/restore": return dispatchBackup(method, pathname, body, connect);
    case "GET /api/downloaders":
    case "POST /api/downloaders":
    case "POST /api/downloaders/send": return dispatchDownloader(route, body, connect);
    case "GET /api/catalog": return catalogRows(await (await connect())("webCatalog"));
    case "GET /api/sites": {
      const call = await connect();
      const sites = await call("webSites");
      // Only known field names may reach HTTP, even when a host returns unexpected data.
      const hasConfigured = Array.isArray(sites) && sites.some((site) => site?.configuredFields?.length);
      return siteRows(sites, hasConfigured ? catalogRows(await call("webCatalog")) : []);
    }
    case "POST /api/sites": {
      const { siteId, allowSearch, offline } = body;
      if (!isId(siteId) || typeof allowSearch !== "boolean" || typeof offline !== "boolean") throw invalid();
      const call = await connect();
      const patch = { siteId, allowSearch, offline };
      if (Object.hasOwn(body, "existing")) {
        if (typeof body.existing !== "boolean") throw invalid();
        patch.existing = body.existing;
      }
      if (Object.hasOwn(body, "inputSetting")) {
        const catalog = catalogRows(await call("webCatalog"));
        patch.inputSetting = credentialEdits(body.inputSetting, catalog.find((site) => site.id === siteId));
      }
      const saved = await call("webSaveSite", patch);
      if (saved?.error === "changed") throw new HttpError(409, "站点列表已更改，请刷新后重试。");
      return { ok: true };
    }
    case "POST /api/cookies": {
      const { siteId, cookies } = body;
      if (!isId(siteId)) throw invalid();
      requiredText(cookies, 16384);
      return countResult(await (await connect())("webImportCookies", { siteId, cookies }));
    }
    case "POST /api/cookiecloud": {
      const { address, uuid, password } = body;
      requiredText(address, 2048); requiredText(uuid, 160); requiredText(password, 1024);
      await (await connect())("webCloudConfig", { address, uuid, password });
      return { ok: true };
    }
    case "POST /api/cookiecloud/sync": return countResult(await (await connect())("webCloudSync"));
    case "POST /api/search": return search(await connect(), body);
    default: throw new HttpError(404, "接口不存在。");
  }
}
