import type { ISiteUserConfig } from "@ptd/site";
import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import { sendMessage } from "@/messages.ts";
import { createMetadataDefaults } from "@/shared/metadataDefaults.ts";
import { extStorage } from "@/storage.ts";
import { withSiteMetadataLock } from "../../shared/siteMetadataLock.ts";

interface BackupSite {
  id: string;
  allowSearch: boolean;
  offline: boolean;
}

function exactFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).length === fields.length &&
    fields.every((name) => Object.hasOwn(value, name))
  );
}

function validateSites(value: unknown): BackupSite[] {
  if (!Array.isArray(value) || value.length > 512) throw new Error("备份站点数量无效");
  const seen = new Set<string>();
  return value.map((row) => {
    if (!exactFields(row, ["id", "allowSearch", "offline"])) throw new Error("备份字段无效");
    const { id, allowSearch, offline } = row;
    if (
      typeof id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(id) ||
      Object.hasOwn(Object.prototype, id) ||
      id === "prototype" ||
      !Object.hasOwn(siteMetadataIndex, id) ||
      seen.has(id) ||
      typeof allowSearch !== "boolean" ||
      typeof offline !== "boolean"
    )
      throw new Error("备份站点或开关无效");
    const definition = siteMetadataIndex[id];
    if (definition.isDead || !definition.urls.some((url) => url.startsWith("https://"))) {
      throw new Error("备份包含已停用的站点");
    }
    seen.add(id);
    return { id, allowSearch, offline };
  });
}

async function readMetadata() {
  return { ...createMetadataDefaults(), ...(await extStorage.getItem("metadata")) };
}

export async function restoreWebSites(input: Record<string, unknown>) {
  if (!exactFields(input, ["mode", "sites"]) || (input.mode !== "apply" && input.mode !== "preview")) {
    throw new Error("恢复参数无效");
  }
  const rows = validateSites(input.sites);
  if (new TextEncoder().encode(JSON.stringify(rows)).byteLength > 65536) throw new Error("备份文件过大");
  const apply = input.mode === "apply";
  const defaults = new Map<string, ISiteUserConfig>();
  if (apply) {
    const state = await readMetadata();
    const missing = rows.filter(({ id }) => !Object.hasOwn(state.sites, id));
    // Fetch the extension's exact Add Site defaults before staging any writes.
    for (let i = 0; i < missing.length; i += 8) {
      await Promise.all(
        missing.slice(i, i + 8).map(async ({ id }) => {
          const config = await sendMessage("getSiteUserConfig", { siteId: id, defaultsOnly: true });
          if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("无法读取站点默认设置");
          defaults.set(id, config);
        }),
      );
    }
  }
  const merge = () => mergeBackupSites(rows, defaults, apply);
  return apply ? withSiteMetadataLock(merge) : merge();
}

async function mergeBackupSites(rows: BackupSite[], defaults: Map<string, ISiteUserConfig>, apply: boolean) {
  const state = await readMetadata();
  const next = {
    ...state,
    sites: { ...state.sites },
    siteNameMap: { ...state.siteNameMap },
    siteHostMap: { ...state.siteHostMap },
  };
  const summary = { added: 0, updated: 0, unchanged: 0, needsCredentials: [] as string[] };
  for (const row of rows) {
    const existing = state.sites[row.id];
    const def = siteMetadataIndex[row.id];
    const site = existing ?? defaults.get(row.id);
    if (apply && !site) throw new Error("本地站点已变更，请重新预览备份");
    const missingKey =
      row.allowSearch &&
      !row.offline &&
      (def.inputFields ?? []).some(
        ({ name, required }) =>
          required &&
          !(
            site?.inputSetting &&
            Object.hasOwn(site.inputSetting, name) &&
            typeof site.inputSetting[name] === "string" &&
            site.inputSetting[name].trim()
          ),
      );
    if (missingKey) summary.needsCredentials.push(row.id);
    const allowSearch = row.allowSearch && !missingKey;
    if (!existing) summary.added++;
    else if ((existing.allowSearch ?? !!def.hasSearch) !== allowSearch || !!existing.isOffline !== row.offline)
      summary.updated++;
    else summary.unchanged++;
    if (!apply) continue;

    next.sites[row.id] = { ...site, allowSearch, isOffline: row.offline };
    next.siteNameMap[row.id] = site?.merge?.name || def.name;
    // Retain mappings outside the backup, including existing custom site URLs.
    const urls = [
      site?.url,
      ...(site?.merge?.urls ?? def.urls),
      ...(site?.merge?.legacyUrls ?? def.legacyUrls ?? []),
      ...(site?.merge?.trackerUrls ?? def.trackerUrls ?? []),
    ];
    for (const url of urls) {
      if (!url || !URL.canParse(url)) continue;
      const host = new URL(url).host;
      if (host && !Object.hasOwn(next.siteHostMap, host)) next.siteHostMap[host] = row.id;
    }
  }
  if (apply && rows.length) await extStorage.setItem("metadata", next);
  return summary;
}
