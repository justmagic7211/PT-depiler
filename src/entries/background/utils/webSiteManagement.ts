import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import { extStorage } from "@/storage.ts";
import { withSiteMetadataLock } from "../../shared/siteMetadataLock.ts";

function managedId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(id) &&
    !Object.hasOwn(Object.prototype, id) &&
    id !== "prototype"
  );
}

export async function webManagedSites() {
  const state = await extStorage.getItem("metadata");
  return Object.entries(state?.sites ?? {})
    .filter(([id]) => managedId(id))
    .map(([id, config]) => {
      const def = Object.hasOwn(siteMetadataIndex, id) ? siteMetadataIndex[id] : undefined;
      const available = !!def && !def.isDead && def.urls.some((u) => u.startsWith("https://"));
      return {
        id,
        name: config?.merge?.name || def?.name || state?.siteNameMap?.[id] || id,
        available,
        offline: !!config?.isOffline,
        allowSearch: config?.allowSearch ?? !!def?.hasSearch,
        configuredFields: (def?.inputFields ?? [])
          .map((f) => f.name)
          .filter((key) => typeof config?.inputSetting?.[key] === "string" && !!config.inputSetting[key].trim()),
      };
    });
}

export async function webRemoveSite(input: Record<string, unknown>) {
  const id = input.siteId;
  if (Object.keys(input).length !== 1 || !Object.hasOwn(input, "siteId") || !managedId(id))
    throw new Error("无效的站点 ID");
  return withSiteMetadataLock(async () => {
    const state = await extStorage.getItem("metadata");
    if (!state?.sites || !Object.hasOwn(state.sites, id)) return { removed: false };
    const sites = { ...state.sites };
    delete sites[id];
    const siteHostMap = { ...state.siteHostMap };
    const siteNameMap = { ...state.siteNameMap };
    delete siteNameMap[id];
    // Old custom sites can contain hosts absent from today's built-in index.
    // Reassign shared hosts just as the extension map builder would (last match wins).
    const unclaimed = new Set(Object.keys(siteHostMap).filter((host) => siteHostMap[host] === id));
    for (const host of unclaimed) delete siteHostMap[host];
    for (const [otherId, config] of Object.entries(sites)) {
      const def = Object.hasOwn(siteMetadataIndex, otherId) ? siteMetadataIndex[otherId] : undefined;
      const addresses = [
        config?.url,
        ...(config?.merge?.urls ?? def?.urls ?? []),
        ...(config?.merge?.legacyUrls ?? def?.legacyUrls ?? []),
        ...(config?.merge?.trackerUrls ?? def?.trackerUrls ?? []),
      ];
      for (const address of addresses) {
        if (typeof address !== "string") continue;
        const host = URL.canParse(address) ? new URL(address).host : address;
        if (unclaimed.has(host)) siteHostMap[host] = otherId;
      }
    }
    await extStorage.setItem("metadata", { ...state, sites, siteNameMap, siteHostMap });
    return { removed: true };
  });
}
