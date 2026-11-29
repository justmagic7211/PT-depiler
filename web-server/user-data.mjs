import { HttpError } from "./http-error.mjs";
import { BridgeError } from "./bridge.mjs";

const states = new Set([
  "ok",
  "empty",
  "offline",
  "unsupported",
  "disabled",
  "needLogin",
  "needInput",
  "blocked",
  "skipped",
  "failed",
]);
const unrefreshable = new Set(["offline", "unsupported", "disabled"]);
const validId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const metric = (n) => (Number.isFinite(n) && n >= 0 ? n : null);

function project(raw) {
  if (!validId(raw?.siteId)) throw new BridgeError("站点统计响应无效。");
  return {
    siteId: raw.siteId,
    status: states.has(raw.status) ? raw.status : "failed",
    uploaded: metric(raw.uploaded),
    downloaded: metric(raw.downloaded),
    ratio: raw.ratio === -1 ? -1 : metric(raw.ratio),
    seeding: Number.isSafeInteger(raw.seeding) ? metric(raw.seeding) : null,
    updatedAt:
      Number.isSafeInteger(raw.updatedAt) && raw.updatedAt > 0 && raw.updatedAt <= 8.64e15 ? raw.updatedAt : null,
  };
}

export async function userData(call, body) {
  if (
    body !== undefined &&
    (!body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => key !== "siteId") ||
      (Object.hasOwn(body, "siteId") && !validId(body.siteId)))
  ) {
    throw new HttpError(400, "刷新参数无效。");
  }
  const raw = await call("webUserData");
  if (!Array.isArray(raw)) throw new BridgeError("站点统计列表无效。");
  const cached = raw.map(project);
  if (body === undefined) return { sites: cached };
  const selected = body.siteId ? cached.filter((site) => site.siteId === body.siteId) : cached;
  if (body.siteId && !selected.length) throw new HttpError(400, "站点尚未配置。");
  const sites = [];
  // Each site gets its own native-host timeout and shares the extension's ordinary refresh queue.
  for (const site of selected) {
    if (unrefreshable.has(site.status)) {
      sites.push(site);
      continue;
    }
    try {
      const next = project(await call("webRefreshUserData", { siteId: site.siteId }));
      if (next.siteId !== site.siteId) throw new BridgeError("站点统计与当前请求不符。");
      sites.push(next);
    } catch {
      sites.push({ ...site, status: "failed" });
    }
  }
  return { sites };
}
