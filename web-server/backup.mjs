import { HttpError } from "./http-error.mjs";
import { BridgeError } from "./bridge.mjs";

const format = "pt-depiler-web-sites";
const version = 1;
const maxSites = 512;
const maxBytes = 64 * 1024;

function exactFields(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validateBackup(document, known) {
  if (
    !exactFields(document, ["format", "version", "sites"]) ||
    document.format !== format ||
    document.version !== version
  ) {
    throw new HttpError(400, "请选择版本 1 的 PT-Depiler Web 站点备份。");
  }
  if (!Array.isArray(document.sites) || document.sites.length > maxSites) {
    throw new HttpError(400, "备份最多包含 512 个站点。");
  }
  const seen = new Set();
  for (const row of document.sites) {
    if (
      !exactFields(row, ["id", "allowSearch", "offline"]) ||
      typeof row.allowSearch !== "boolean" ||
      typeof row.offline !== "boolean" ||
      typeof row.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(row.id) ||
      row.id === "prototype" ||
      Object.hasOwn(Object.prototype, row.id)
    ) {
      throw new HttpError(400, "站点条目包含无效字段，仅可导入站点 ID 和两个开关。");
    }
    if (!known.has(row.id)) throw new HttpError(400, "备份包含本机目录中不存在或已停用的站点。");
    if (seen.has(row.id)) throw new HttpError(400, "备份包含重复的站点 ID。");
    seen.add(row.id);
  }
  if (Buffer.byteLength(JSON.stringify(document)) > maxBytes) throw new HttpError(413, "备份文件超过 64 KiB。");
  return document;
}

export async function dispatchBackup(method, pathname, body, connect) {
  const route = method + " " + pathname;
  if (!["GET /api/backup", "POST /api/backup/preview", "POST /api/backup/restore"].includes(route)) {
    throw new HttpError(404, "备份接口不存在。");
  }
  const call = await connect();
  const catalog = await call("webCatalog");
  if (!Array.isArray(catalog)) throw new BridgeError("扩展返回的站点目录无效。");
  const known = new Set(catalog.map((entry) => entry?.id));
  if (method === "GET") {
    const stored = await call("webSites");
    if (!Array.isArray(stored)) throw new BridgeError("扩展返回的站点列表无效。");
    const sites = stored.map(({ id, allowSearch, offline }) => ({ id, allowSearch, offline }));
    return validateBackup({ format, version, sites }, known);
  }
  const { sites } = validateBackup(body, known);
  const mode = pathname === "/api/backup/preview" ? "preview" : "apply";
  const result = await call("webRestoreSites", { mode, sites });
  const ids = new Set(sites.map((s) => s.id));
  if (
    !result ||
    ![result.added, result.updated, result.unchanged].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    result.added + result.updated + result.unchanged !== sites.length ||
    !Array.isArray(result.needsCredentials) ||
    !result.needsCredentials.every((id) => ids.has(id)) ||
    new Set(result.needsCredentials).size !== result.needsCredentials.length
  ) {
    throw new BridgeError("扩展返回的恢复统计无效。");
  }
  return {
    total: sites.length,
    added: result.added,
    updated: result.updated,
    unchanged: result.unchanged,
    needsCredentials: result.needsCredentials,
  };
}
