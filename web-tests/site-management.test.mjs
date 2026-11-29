import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { createPinia, defineStore } from "pinia";
import { dispatchSiteManagement } from "../web-server/site-management.mjs";
import { siteTypesUrl } from "./site-types.mjs";

const index = {
  first: { name: "First", urls: ["https://first.invalid/"], hasSearch: true, inputFields: [{ name: "key" }] },
  active: { name: "Active", urls: ["https://active.invalid/"], trackerUrls: ["udp://shared.invalid:82/announce"] },
  retired: { name: "Retired", isDead: true, urls: ["https://retired.invalid/"] },
};
const fake = (code) => "data:text/javascript," + encodeURIComponent(code);
const modules = {
  "@ptd/site/metadataIndex": "export const siteMetadataIndex = " + JSON.stringify(index),
  "@/storage.ts":
    "export const extStorage = {getItem:(key)=>globalThis.manageTest.read(key),setItem:(key,value)=>globalThis.manageTest.write(key,value)}",
  "@/messages.ts":
    "export const USER_INFO_QUEUE_CANCELLED='cancelled';export function onMessage(){};export function sendMessage(method,data){if(method==='getExtStorage') return globalThis.manageTest.read(data); if(method==='setExtStorage') return globalThis.manageTest.write(data.key,data.value); throw Error(method)}",
  "~/extends/axios/replaceUnsafeHeader.ts": "export const setupReplaceUnsafeHeader=x=>x",
  "~/extends/axios/retryWhenCloudflareBlock.ts":
    "export const setupRetryWhenCloudflareBlock=x=>x;export const isCloudflareBlocked=()=>false",
  "~/helper.ts": "export const sleep=()=>Promise.resolve()",
  "./site.ts": "export function getSiteInstance(){throw Error('unexpected network')}",
  "./logger.ts": "export function logger(){}",
  "./offscreen.ts": "export async function setupOffscreenDocument(){}",
};
const hooks = registerHooks({
  resolve(id, ctx, next) {
    if (id === "@ptd/site") return { url: siteTypesUrl, shortCircuit: true };
    if (id === "@/shared/metadataDefaults.ts")
      return { url: new URL("../src/entries/shared/metadataDefaults.ts", import.meta.url).href, shortCircuit: true };
    return Object.hasOwn(modules, id) ? { url: fake(modules[id]), shortCircuit: true } : next(id, ctx);
  },
});
const { webManagedSites, webRemoveSite } = await import("../src/entries/background/utils/webSiteManagement.ts");
const { store: storeRuntime } = await import("../src/packages/site/utils/adapter.ts");
const { setSiteLastUserInfo } = await import("../src/entries/offscreen/utils/userInfo.ts");
const { restoreWebSites } = await import("../src/entries/background/utils/webBackup.ts");
const { webDownloaderMethods } = await import("../src/entries/background/utils/webDownloaders.ts");
const { piniaWebExtPersistencePlugin } = await import("../src/extends/pinia/webExtPersistence.ts");
hooks.deregister();

function profile(t) {
  const secret = "fixture-credential";
  const disk = {
    metadata: {
      sites: {
        first: { inputSetting: { key: secret }, runtimeSettings: { token: secret } },
        active: {},
        retired: {},
        legacy: {},
      },
      siteHostMap: {
        "first.invalid": "first",
        "alias.invalid": "first",
        "shared.invalid:82": "first",
        "active.invalid": "active",
      },
      siteNameMap: { first: "First", legacy: "Old site" },
      lastUserInfo: { first: { uploaded: 3 } },
      downloaders: { client: { password: secret } },
    },
    userInfo: { first: { "2000-01-01": { uploaded: 1 } } },
    searchResultSnapshot: { z: [{ site: "first" }] },
    ptd_web_cookiecloud: { password: secret },
    torrentFavorite: { items: ["first"] },
  };
  let hold;
  const fixture = {
    async read(key) {
      const snapshot = structuredClone(disk[key]);
      if (hold && key === "metadata") {
        const h = hold;
        hold = null;
        h.started();
        await h.release;
      }
      return snapshot;
    },
    async write(key, value) {
      disk[key] = structuredClone(value);
    },
    pauseRead() {
      let started, release;
      const wait = new Promise((r) => (started = r));
      const pause = new Promise((r) => (release = r));
      hold = { started, release: pause };
      return { wait, release };
    },
  };
  globalThis.manageTest = fixture;
  t.after(() => delete globalThis.manageTest);
  return { disk, fixture, secret };
}

test("managed list and removal support missing credentials, retired and legacy rows while retaining history", async (t) => {
  const { disk, secret } = profile(t);
  const old = structuredClone(disk);
  const call = async (method, input) => {
    if (method === "webManagedSites")
      return (await webManagedSites()).map((s) => ({
        ...s,
        internal: secret,
        configuredFields: [...s.configuredFields, secret],
      }));
    if (method === "webCatalog") return [{ id: "first", inputFields: [{ name: "key" }] }, { id: "active" }];
    if (method === "webRemoveSite") return webRemoveSite(input);
    throw Error("Unexpected method");
  };
  const dispatch = (method, pathname, body) =>
    dispatchSiteManagement(method, "/api/sites/" + pathname, body, async () => call);
  const rows = await dispatch("GET", "manage");
  assert.deepEqual(
    rows.map((s) => [s.id, s.available]),
    [
      ["first", true],
      ["active", true],
      ["retired", false],
      ["legacy", false],
    ],
  );
  assert.deepEqual(rows[0].configuredFields, ["key"]);
  assert.ok(!JSON.stringify(rows).includes(secret));
  for (const id of ["first", "legacy", "retired"]) {
    assert.deepEqual(await dispatch("POST", "remove", { siteId: id }), { removed: true });
    assert.deepEqual(await dispatch("POST", "remove", { siteId: id }), { removed: false });
  }
  assert.deepEqual(disk.metadata.sites, { active: {} });
  assert.deepEqual(disk.metadata.siteHostMap, { "shared.invalid:82": "active", "active.invalid": "active" });
  assert.equal(disk.metadata.siteNameMap.first, undefined);
  assert.deepEqual(disk.metadata.lastUserInfo, old.metadata.lastUserInfo);
  assert.deepEqual(disk.metadata.downloaders, old.metadata.downloaders);
  for (const key of ["userInfo", "searchResultSnapshot", "ptd_web_cookiecloud", "torrentFavorite"])
    assert.deepEqual(disk[key], old[key]);
  await assert.rejects(dispatch("POST", "remove", { siteId: "constructor" }), { status: 400 });
  await assert.rejects(dispatch("POST", "remove", { siteId: "active", all: true }), { status: 400 });
});

test("late adapter and statistics writes cannot re-create a removed site", async (t) => {
  const { disk, fixture } = profile(t);
  const paused = fixture.pauseRead();
  const refreshing = setSiteLastUserInfo({ site: "first", status: 3, uploaded: 5, updateAt: Date.now() });
  await paused.wait;
  const remove = webRemoveSite({ siteId: "first" });
  paused.release();
  await Promise.all([refreshing, remove]);
  await storeRuntime("first", "token", "late-token");
  await storeRuntime("first", "levelRequirements", [], "merge");
  assert.ok(!Object.hasOwn(disk.metadata.sites, "first"));
  assert.equal(disk.metadata.lastUserInfo.first.uploaded, 5);
  assert.equal(Object.keys(disk.userInfo.first).length, 2);
  await storeRuntime("active", "token", "cache");
  assert.equal(disk.metadata.sites.active.runtimeSettings.token, "cache");
});

test("a delayed original extension options save cannot resurrect a site or its host entries", async (t) => {
  const { disk, fixture } = profile(t);
  let listener;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: await fixture.read(key) }),
        set: async (value) => {
          for (const [k, v] of Object.entries(value)) await fixture.write(k, v);
        },
      },
      onChanged: {
        addListener(cb) {
          listener = cb;
        },
        removeListener() {},
      },
    },
  };
  t.after(() => delete globalThis.chrome);
  const options = defineStore("metadata", { state: () => ({ sites: {}, siteHostMap: {}, siteNameMap: {} }) })(
    createPinia(),
  );
  const plugin = piniaWebExtPersistencePlugin({ store: options, options: { persistWebExt: true } });
  await plugin.$onReady(() => {});
  const old = structuredClone(disk.metadata);
  const save = plugin.$save();
  await webRemoveSite({ siteId: "first" });
  await save; // Deliberately delay the storage event until after the pending save.
  assert.ok(!Object.hasOwn(disk.metadata.sites, "first"));
  assert.equal(disk.metadata.siteHostMap["shared.invalid:82"], "active");
  listener({ metadata: { oldValue: old, newValue: structuredClone(disk.metadata) } }, "local");
  assert.ok(!Object.hasOwn(options.sites, "first"));
  plugin.$disposeWebExt();
});

test("a removal cannot overwrite concurrent downloader or backup changes", async (t) => {
  const { disk, fixture } = profile(t);
  const paused = fixture.pauseRead();
  const removing = webRemoveSite({ siteId: "first" });
  await paused.wait;
  const saveDownloader = new Map(webDownloaderMethods).get("webSaveDownloader");
  const saving = saveDownloader({ name: "LAN", address: "http://127.0.0.1:10101", type: "qBittorrent", enabled: true });
  const restoring = restoreWebSites({ mode: "apply", sites: [{ id: "active", allowSearch: true, offline: true }] });
  await new Promise((resolve) => setImmediate(resolve));
  paused.release();
  const [, { id }] = await Promise.all([removing, saving, restoring]);
  assert.equal(disk.metadata.downloaders[id]?.name, "LAN");
  assert.equal(disk.metadata.sites.active.isOffline, true);
  assert.ok(!Object.hasOwn(disk.metadata.sites, "first"));
});
