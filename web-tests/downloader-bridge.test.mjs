import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const source = (text) => "data:text/javascript," + encodeURIComponent(text);
const aliases = new Map([
  ["./offscreen.ts", source("export async function setupOffscreenDocument() {}")],
  ["@/shared/metadataDefaults.ts", new URL("../src/entries/shared/metadataDefaults.ts", import.meta.url).href],
  [
    "@ptd/site/metadataIndex",
    source('export const siteMetadataIndex = {sample: {urls:["https://site.invalid/"],hasSearch:true}}'),
  ],
  [
    "@/messages.ts",
    source("export async function sendMessage(method, params) {return globalThis.searchFixture(method, params)}"),
  ],
  [
    "@/storage.ts",
    source(
      "export const extStorage={getItem:async()=>structuredClone(globalThis.profile),setItem:async(_,value)=>{globalThis.profile=structuredClone(value)}}",
    ),
  ],
]);
const hooks = registerHooks({
  resolve(key, ctx, next) {
    return aliases.has(key) ? { shortCircuit: true, url: aliases.get(key) } : next(key, ctx);
  },
});
const { webDownloaderMethods } = await import("../src/entries/background/utils/webDownloaders.ts");
hooks.deregister();
const methods = new Map(webDownloaderMethods);
const call = (method, args = {}) => methods.get(method)(args);

test("profile edits, secret rotation, capability scope and file transfer use the same native handlers as the service", async () => {
  globalThis.profile = { downloaders: {}, sites: { sample: { allowSearch: true } } };
  const row = {
    site: "sample",
    id: 42,
    title: "Fixture",
    url: "https://site.invalid/details.php?id=42",
    link: "https://site.invalid/download.php?passkey=fixture-site-secret",
  };
  globalThis.searchFixture = (method) => {
    if (method === "getSiteUserConfig") return { downloadInterval: 3 };
    assert.equal(method, "getSiteSearchResult");
    return { status: 3, data: [row] };
  };
  let calls = 0;
  globalThis.chrome = {
    runtime: {
      async sendMessage({ type, torrent }) {
        if (type === "web-download-history") return { receipt: crypto.randomUUID() };
        assert.equal(type, "web-torrent-file");
        calls++;
        assert.equal(torrent.link, row.link);
        return { size: 3, encoded: "YWJj" };
      },
    },
  };
  const config = { name: "LAN", address: "http://127.0.0.1:10101", type: "qBittorrent", enabled: true };
  const { id } = await call("webSaveDownloader", { ...config, username: "alice", password: "fixture-client-secret" });
  await call("webSaveDownloader", { ...config, id, name: "New name" });
  assert.equal(globalThis.profile.downloaders[id].password, "fixture-client-secret");
  const [listed] = await call("webListDownloaders");
  assert.ok(listed.hasPassword && !JSON.stringify(listed).includes("fixture-client-secret"));
  assert.deepEqual(await call("webSaveDownloader", { ...config, id, address: "http://other.invalid" }), {
    error: "credentials",
  });
  assert.equal(globalThis.profile.downloaders[id].address, config.address);
  const { data } = await call("webSearchTorrents", { siteId: "sample", keyword: "Fixture" });
  assert.equal(JSON.stringify(data).includes("fixture-site-secret"), false);
  const send = { siteId: "sample", handle: data[0].downloadHandle, downloaderId: id };
  assert.deepEqual(await call("webPrepareTorrent", { ...send, url: row.link }), { error: "expired" });
  assert.deepEqual(await call("webPrepareTorrent", { ...send, siteId: "other" }), { error: "expired" });
  globalThis.profile.sites.sample.isOffline = true;
  assert.deepEqual(await call("webPrepareTorrent", send), { error: "site" });
  globalThis.profile.sites.sample.isOffline = false;
  globalThis.profile.downloaders[id].excludedSites = ["sample"];
  assert.deepEqual(await call("webPrepareTorrent", send), { error: "client" });
  globalThis.profile.downloaders[id].excludedSites = [];
  const file = await call("webPrepareTorrent", send);
  assert.equal(calls, 1);
  assert.equal(file.size, 3);
  assert.deepEqual(await call("webPrepareTorrent", send), { error: "interval" });
  assert.deepEqual(await call("webTorrentChunk", { transfer: file.transfer, index: 0 }), { data: "YWJj" });
  assert.deepEqual(await call("webTorrentChunk", { transfer: file.transfer, index: 0 }), {});
  await call("webSaveDownloader", { ...config, id, type: "Transmission", clearCredentials: true });
  assert.equal(globalThis.profile.downloaders[id].password, "");
  globalThis.profile.sites.sample.uploadSpeedLimit = 1;
  assert.deepEqual(await call("webPrepareTorrent", send), { error: "limit" });
  assert.equal(calls, 1);
  await call("webSaveDownloader", { ...config, id, autoStart: false });
  assert.equal(globalThis.profile.downloaders[id].feature.DefaultAutoStart, false);
  assert.equal((await call("webListDownloaders"))[0].autoStart, false);
  await call("webSaveDownloader", { ...config, id, enabled: false });
  assert.deepEqual(await call("webPrepareTorrent", send), { error: "client" });
});
