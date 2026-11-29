import { BridgeError } from "./bridge.mjs";
import { HttpError } from "./http-error.mjs";

const validId = (id) =>
  typeof id === "string" &&
  /^[A-Za-z0-9_-]{1,100}$/.test(id) &&
  id !== "prototype" &&
  !Object.hasOwn(Object.prototype, id);

export async function dispatchSiteManagement(method, pathname, body, connect) {
  if (method === "GET" && pathname === "/api/sites/manage") {
    const call = await connect();
    const [rows, catalog] = await Promise.all([call("webManagedSites"), call("webCatalog")]);
    if (!Array.isArray(rows) || !Array.isArray(catalog)) throw new BridgeError("已添加站点响应无效。");
    const permitted = new Map(
      catalog
        .filter((entry) => validId(entry?.id))
        .map((entry) => [
          entry.id,
          new Set((Array.isArray(entry.inputFields) ? entry.inputFields : []).map((f) => f?.name).filter(validId)),
        ]),
    );
    return rows
      .filter((row) => validId(row?.id))
      .map((row) => ({
        id: row.id,
        name: typeof row.name === "string" ? row.name : row.id,
        available: row.available === true && permitted.has(row.id),
        offline: row.offline === true,
        allowSearch: row.allowSearch === true,
        configuredFields: Array.isArray(row.configuredFields)
          ? [...new Set(row.configuredFields.filter((f) => permitted.get(row.id)?.has(f)))]
          : [],
      }));
  }
  if (method === "POST" && pathname === "/api/sites/remove") {
    if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, "siteId") || !validId(body.siteId)) {
      throw new HttpError(400, "站点 ID 无效。");
    }
    const { removed } = await (await connect())("webRemoveSite", { siteId: body.siteId });
    if (typeof removed !== "boolean") throw new BridgeError("站点移除结果无效。");
    return { removed };
  }
  throw new HttpError(404, "站点管理接口不存在。");
}
