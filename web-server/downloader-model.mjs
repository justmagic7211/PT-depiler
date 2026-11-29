// Shared by the HTTP service and the dedicated browser build.
export const clientTypes = ["qBittorrent", "Transmission"];
export const maxTorrentBytes = 8 * 1024 * 1024;
export const chunkBytes = 192 * 1024;
export const uuid = (value) =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const validId = (value) =>
  typeof value === "string" &&
  /^[a-zA-Z0-9_-]{1,100}$/.test(value) &&
  value !== "prototype" &&
  !Object.hasOwn(Object.prototype, value);

export function cleanText(value, max) {
  return (
    typeof value === "string" && !!value.trim() && value.length <= max && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
  );
}

// Keep credentials out of the address and support reverse proxy path prefixes.
export function clientAddress(raw) {
  if (!cleanText(raw, 2048) || raw !== raw.trim() || /[?#@\\]/u.test(raw)) throw new Error();
  const url = new URL(raw);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !/^\/(?:[a-zA-Z0-9_.~/-]+)?$/.test(url.pathname)
  )
    throw new Error();
  return url.href.replace(/\/+$/, "");
}

export function onlyKeys(input, keys) {
  return (
    !!input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(input)) &&
    Object.keys(input).every((k) => keys.includes(k))
  );
}

/** @returns {{id?: string, type: string, name: string, address: string, enabled: boolean, username?: string, password?: string, clearCredentials?: boolean, autoStart?: boolean}} */
export function configEdit(body) {
  if (
    !onlyKeys(body, [
      "id",
      "type",
      "name",
      "address",
      "username",
      "password",
      "enabled",
      "clearCredentials",
      "autoStart",
    ]) ||
    (body.clearCredentials !== undefined && typeof body.clearCredentials !== "boolean") ||
    (body.autoStart !== undefined && typeof body.autoStart !== "boolean") ||
    (body.id !== undefined && !validId(body.id)) ||
    !clientTypes.includes(body.type) ||
    !cleanText(body.name, 80) ||
    typeof body.enabled !== "boolean"
  )
    throw new Error();
  const edit = { type: body.type, address: clientAddress(body.address), name: body.name.trim(), enabled: body.enabled };
  if (body.id !== undefined) edit.id = body.id;
  if (body.clearCredentials) edit.clearCredentials = true;
  if (body.autoStart !== undefined) edit.autoStart = body.autoStart;
  for (const key of ["username", "password"]) {
    if (body[key] === undefined) continue;
    if (!cleanText(body[key], key === "username" ? 256 : 1024)) throw new Error();
    edit[key] = body[key];
  }
  return edit;
}

export function publicClient(config) {
  if (!config || !validId(config.id) || !clientTypes.includes(config.type) || !cleanText(config.name, 80))
    throw new Error();
  return {
    id: config.id,
    name: config.name,
    type: config.type,
    address: clientAddress(config.address),
    enabled: config.enabled === true,
    autoStart: (config.feature?.DefaultAutoStart ?? config.autoStart) !== false,
    excludedSites: Array.isArray(config.excludedSites) ? config.excludedSites.filter(validId) : [],
    hasUsername: config.hasUsername === true || !!config.username,
    hasPassword: config.hasPassword === true || !!config.password,
  };
}
