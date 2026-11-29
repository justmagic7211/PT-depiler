import { getDomain } from "tldts";

/** Write-only Cookie imports. The caller selects sites; remote data cannot select a destination URL. */
type ImportedCookie = Pick<
  chrome.cookies.SetDetails,
  "name" | "value" | "url" | "path" | "secure" | "httpOnly" | "sameSite" | "expirationDate"
>;

function validPair(name: unknown, value: unknown): name is string {
  return (
    typeof name === "string" &&
    /^[!#$%&'*+.^_`|~0-9a-zA-Z-]+$/.test(name) &&
    typeof value === "string" &&
    !/[\x00-\x1f\x7f;]/.test(value) &&
    name.length + value.length <= 4096
  );
}

export function parseCookieHeader(header: unknown, site: URL): ImportedCookie[] {
  if (typeof header !== "string" || !header.trim() || header.length > 16384 || /[\r\n]/.test(header)) {
    throw new Error("请输入单行 Cookie 请求头的值");
  }
  const seen = new Set<string>();
  return header
    .trim()
    .split(";")
    .map((pair) => {
      const equal = pair.indexOf("=");
      const name = pair.slice(0, equal).trim();
      const value = pair.slice(equal + 1).trim();
      if (equal < 1 || !validPair(name, value) || seen.has(name)) throw new Error("Cookie 名称或格式无效");
      seen.add(name);
      return { url: site.origin, name, value, path: "/", secure: true, httpOnly: true };
    });
}

export function cookiesForSites(data: unknown, hosts: ReadonlyMap<string, URL>, now = Date.now()): ImportedCookie[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("CookieCloud 缺少 cookie_data");
  const result = new Map<string, ImportedCookie>();
  const wwwAliases = new Map<string, ImportedCookie>();
  for (const records of Object.values(data)) {
    if (!Array.isArray(records)) throw new Error("CookieCloud 的 Cookie 列表无效");
    for (const item of records) {
      if (!item || typeof item.domain !== "string") continue;
      if (item.partitionKey || !validPair(item.name, item.value)) continue;
      const domain = item.domain.toLowerCase().replace(/^\./, "");
      const exact = hosts.get(domain);
      const domainCookie = item.hostOnly === false || (item.hostOnly == null && item.domain.startsWith("."));
      // A registrable parent-domain cookie may be projected to a configured www host.
      // Treat private suffixes as boundaries and always write a host-only cookie.
      const www = domainCookie ? hosts.get("www." + domain) : undefined;
      const alias = www && getDomain(domain, { allowPrivateDomains: true }) === domain ? www : undefined;
      if (!exact && !alias) continue;
      const path = item.path ?? "/";
      if (typeof path !== "string" || !path.startsWith("/") || /[\x00-\x1f\x7f]/.test(path)) continue;
      const expires = item.expirationDate;
      if (expires != null && (!Number.isFinite(expires) || expires <= now / 1000)) continue;
      const attributes: Omit<ImportedCookie, "url"> = {
        name: item.name,
        value: item.value,
        path,
        secure: true,
        httpOnly: item.httpOnly === true,
      };
      if (typeof expires === "number" && !item.session) attributes.expirationDate = expires;
      if (["lax", "strict", "no_restriction"].includes(item.sameSite)) attributes.sameSite = item.sameSite;
      if (exact) result.set(JSON.stringify([exact.origin, path, item.name]), { ...attributes, url: exact.origin });
      if (alias) wwwAliases.set(JSON.stringify([alias.origin, path, item.name]), { ...attributes, url: alias.origin });
    }
  }
  // A more specific cookie supplied for the www host takes precedence over the parent.
  for (const [key, cookie] of wwwAliases) if (!result.has(key)) result.set(key, cookie);
  return [...result.values()];
}

export function cloudSettings(input: Record<string, unknown>) {
  const { address, uuid, password } = input;
  if (
    typeof uuid !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(uuid) ||
    typeof password !== "string" ||
    !password.length ||
    password.length > 1024 ||
    typeof address !== "string"
  ) {
    throw new Error("请输入有效的 CookieCloud 地址、UUID 和密码");
  }
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error("CookieCloud 地址无效");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("CookieCloud 需要不含账号、查询或片段的 HTTPS 地址");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return { address: url.href, uuid, password };
}
