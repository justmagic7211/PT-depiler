import { validId } from "./downloader-model.mjs";
export const resultLimit = 200;

export function siteOrigins(siteId, urls) {
  const origins = new Set();
  for (const raw of urls) {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) continue;
    origins.add(url.origin);
    // Piggo signs each download on its separate laboratory API.
    if (siteId === "piggo" && url.origin === "https://piggo.me") origins.add("https://api.piggo.me");
    // The native M-Team adapter explicitly derives its API origin from each web mirror.
    if (siteId === "mteam" && url.hostname.split(".").length >= 3) {
      url.hostname = url.hostname.replace(/^[^.]+\./, "api.");
      origins.add(url.origin);
    }
  }
  return origins;
}

export function scopedUrl(raw, base, origins) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 4096) throw new Error();
  const url = new URL(raw, base);
  if (!origins.has(url.origin) || url.username || url.password) throw new Error();
  url.hash = "";
  return url.href;
}

function displayDetail(raw, base, origins) {
  if (!raw) return "";
  const url = new URL(scopedUrl(raw, base, origins));
  if (/^\/(details|torrents)\.php$/.test(url.pathname) && /^\d{1,20}$/.test(url.searchParams.get("id") ?? "")) {
    return url.origin + url.pathname + "?id=" + url.searchParams.get("id");
  }
  return /^\/(torrents|detail)\/\d{1,20}\/?$/.test(url.pathname) ? url.origin + url.pathname : "";
}

export class SearchHandles {
  // The caller resolves siteId against the configured built-in catalog before projecting.
  #sites = new Map();
  constructor(capacity = resultLimit, lifetime = 600000) { this.capacity = capacity; this.lifetime = lifetime; }

  project(siteId, urls, items) {
    const base = urls[0];
    const origins = siteOrigins(siteId, urls);
    const rows = [];
    const now = Date.now();
    for (const [id, site] of this.#sites) {
      if (site.expires <= now) this.#sites.delete(id);
    }
    const site = this.#sites.get(siteId) ?? { entries: new Map(), expires: 0 };
    const until = now + this.lifetime;
    let issued = 0;
    for (const item of items.slice(0, resultLimit)) {
      if (typeof item?.title !== "string") continue;
      const id = Number.isSafeInteger(item.id) || (typeof item.id === "string" && /^\d{1,20}$/.test(item.id)) ? item.id : "";
      const row = { id, title: item.title.slice(0, 256), url: "" };
      for (const key of ["size", "seeders", "leechers"]) if (Number.isFinite(item[key])) row[key] = item[key];
      rows.push(row);
      if (item.site !== siteId) continue;
      try {
        row.url = displayDetail(item.url, base, origins);
        const torrent = { site: siteId, id, title: row.title };
        if (typeof item.id === "string" && validId(item.id)) torrent.id = item.id;
        if (item.url) torrent.url = scopedUrl(item.url, base, origins);
        if (item.link) torrent.link = scopedUrl(item.link, base, origins);
        if (!torrent.id && !torrent.link && !torrent.url) continue;
        const handle = crypto.randomUUID();
        site.entries.set(handle, { torrent, until });
        row.downloadHandle = handle;
        issued++;
      } catch { /* External links and magnet-only results are display-only. */ }
    }
    if (issued) {
      // A search may retire this site's oldest results, but every handle in the response must survive.
      const limit = Math.max(this.capacity, issued);
      while (site.entries.size > limit) site.entries.delete(site.entries.keys().next().value);
      site.expires = until;
      this.#sites.set(siteId, site);
    }
    return rows;
  }

  get(siteId, handle) {
    const entries = this.#sites.get(siteId)?.entries;
    const hit = entries?.get(handle);
    if (!hit) return;
    if (hit.until > Date.now()) return { ...hit.torrent };
    entries.delete(handle);
    if (!entries.size) this.#sites.delete(siteId);
  }
}
