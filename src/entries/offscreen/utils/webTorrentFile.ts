import { getSite, type ITorrent, type TSiteUrl } from "@ptd/site";
import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import { getSiteUserConfig } from "./site.ts";
import { resolveTorrentFile } from "./webTorrentFetch.ts";
import { scopedUrl, siteOrigins } from "../../../../web-server/torrent-scope.mjs";

async function fileFor(torrent: ITorrent) {
  const id = torrent.site;
  if (!Object.hasOwn(siteMetadataIndex, id)) throw new Error();
  const def = siteMetadataIndex[id];
  const config = await getSiteUserConfig(id);
  if (def.isDead || config.isOffline || !(config.allowSearch ?? def.hasSearch)) throw new Error();
  const urls = def.urls.filter((raw) => raw.startsWith("https://"));
  const origins = siteOrigins(id, urls);
  const base = scopedUrl(config.url || urls[0], urls[0], origins);
  // Builtin behavior and login settings only. Metadata overrides may contain arbitrary requests.
  const site = await getSite<"public">(id, {
    url: base as TSiteUrl,
    inputSetting: config.inputSetting,
    runtimeSettings: config.runtimeSettings,
    downloadLinkAppendix: config.downloadLinkAppendix,
    timeout: 20000,
  });
  return resolveTorrentFile(site, torrent, base, origins);
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg?.type !== "web-torrent-file") return;
  // Chromium offscreen documents expose runtime messaging and getURL, but not getManifest.
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    sender.url !== chrome.runtime.getURL("src/entries/background/main.js")
  )
    return;
  fileFor(msg.torrent).then(respond, () => respond(null));
  return true;
});
