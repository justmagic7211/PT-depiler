import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { siteTypesUrl } from "./site-types.mjs";
import test from "node:test";

// Load the production service worker handlers with a fresh profile and a small
// site index. Only the Chrome/extension messaging boundaries are replaced.
const shared = new URL("../src/entries/shared/metadataDefaults.ts", import.meta.url).href;
const cryptoModule = new URL("../src/packages/utils/crypto.ts", import.meta.url).href;
const source = (code) => "data:text/javascript," + encodeURIComponent(code);
const aliases = new Map([
  ["./offscreen.ts", source("export async function setupOffscreenDocument() {}")],
  ["@ptd/site/types/base", siteTypesUrl],
  ["@ptd/utils/crypto.ts", cryptoModule],
  ["@/shared/metadataDefaults.ts", shared],
  [
    "@ptd/site/metadataIndex",
    source(`export const siteMetadataIndex = {
    a:{name:"First",urls:["https://one.example/"],hasSearch:true},
    b:{name:"Second",urls:["https://two.example/"],hasSearch:true},
    keyed:{name:"Keyed",urls:["https://keys.example/"],hasSearch:true,inputFields:[
      {name:"rsskey",label:"RSS key",hint:"RSS settings",required:false},
      {name:"apiKey",label:"API key",hint:"Account settings",required:true}]},
    retired:{name:"Retired",urls:["https://old.example/"],isDead:true}
  };`),
  ],
  [
    "@/messages.ts",
    source(
      "export function onMessage(){}; export async function sendMessage(...args) {return globalThis.bridgeMessages ? globalThis.bridgeMessages(...args) : {sortIndex:100}}",
    ),
  ],
  [
    "@/storage.ts",
    source(`export const extStorage = {
    async getItem(key) {return structuredClone(globalThis.storage[key])},
    async setItem(key,value) {globalThis.storage[key] = structuredClone(value)}
  }`),
  ],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/offscreen/utils/site.ts")) {
      const mock = {
        "@ptd/site":
          "export const NO_IMAGE='',getFavicon=()=>{},getFaviconMetadata={},getSite=()=>{},checkSiteMetadataAllow=()=>true,getDefinedSiteMetadata=()=>globalThis.fakeDefinition()",
        "./logger.ts": "export function logger(){}",
        "../adapter/indexdb.ts": "export const ptdIndexDb = {}",
      }[specifier];
      if (mock) return { url: source(mock), shortCircuit: true };
    }
    if (aliases.has(specifier)) return { url: aliases.get(specifier), shortCircuit: true };
    return next(specifier, context);
  },
});
const { dispatchWebMethod: call } = await import("../src/entries/background/utils/webBridge.ts");
const { getSiteUserConfig } = await import("../src/entries/offscreen/utils/site.ts");
const { md5Hex, aesEncryptOpenSsl } = await import(cryptoModule);
hooks.deregister();

test("adding a site cannot reuse credentials deleted while fetching its defaults", async (t) => {
  globalThis.storage = { metadata: { sites: { keyed: { inputSetting: { apiKey: "deleted-fixture-key" } } } } };
  globalThis.bridgeMessages = (method, data) => {
    if (method === "getSiteUserConfig") return getSiteUserConfig(data.siteId, data.flush, data.defaultsOnly);
    assert.equal(method, "getExtStorage");
    return structuredClone(storage[data]);
  };
  globalThis.fakeDefinition = () => {
    // The original extension removes this site's configuration during the asynchronous metadata lookup.
    delete storage.metadata.sites.keyed;
    return { userInputSettingMeta: [{ name: "apiKey" }] };
  };
  t.after(() => {
    delete globalThis.storage;
    delete globalThis.bridgeMessages;
    delete globalThis.fakeDefinition;
  });
  await assert.rejects(
    call("webSaveSite", { siteId: "keyed", existing: false, allowSearch: true, offline: false }),
    /必填/,
  );
  assert.ok(!Object.hasOwn(storage.metadata.sites, "keyed"));
});

test("configured site fields are write-only, preserve blank edits, and reject invalid updates atomically", async (t) => {
  globalThis.storage = {};
  t.after(() => {
    delete globalThis.storage;
  });
  const save = (inputSetting, allowSearch = true) =>
    call("webSaveSite", {
      siteId: "keyed",
      offline: false,
      allowSearch,
      inputSetting,
    });
  await assert.rejects(save({ rsskey: "synthetic-secondary" }));
  assert.equal(storage.metadata, undefined);
  const secret = "synthetic-api-value";
  const result = await save({ apiKey: secret, rsskey: "synthetic-secondary" });
  assert.deepEqual(result, { ok: true });
  for (const invalid of [
    { other: "x" },
    { apiKey: 7 },
    { apiKey: "x".repeat(4097) },
    { apiKey: "x\r\ny" },
    JSON.parse('{"__proto__":"invalid"}'),
    { constructor: "invalid" },
  ]) {
    await assert.rejects(save(invalid));
  }
  await save({ apiKey: "", rsskey: "  " }, false);
  await save(undefined);
  assert.deepEqual(storage.metadata.sites.keyed.inputSetting, { apiKey: secret, rsskey: "synthetic-secondary" });
  const sites = await call("webSites");
  assert.deepEqual(sites[0].configuredFields, ["rsskey", "apiKey"]);
  const catalog = await call("webCatalog");
  assert.equal(catalog.find((site) => site.id === "keyed").inputFields[1].required, true);
  assert.equal(JSON.stringify([result, sites, catalog]).includes(secret), false);
  await save({ apiKey: "rotated" });
  assert.deepEqual(storage.metadata.sites.keyed.inputSetting, { apiKey: "rotated", rsskey: "synthetic-secondary" });
});

test("blank profile supports adding, editing and syncing without opening the extension options page", async (t) => {
  globalThis.storage = {};
  const written = [];
  globalThis.chrome = {
    storage: {
      local: { set: async (data) => Object.assign(storage, data), get: async (key) => ({ [key]: storage[key] }) },
    },
    cookies: {
      set: async (data) => {
        written.push(data);
        return data;
      },
    },
  };
  t.after(() => {
    delete globalThis.storage;
    delete globalThis.chrome;
  });
  const catalog = await call("webCatalog");
  assert.deepEqual(
    catalog.map((x) => x.id),
    ["a", "b", "keyed"],
  );
  const save = (siteId, offline = false) => call("webSaveSite", { siteId, allowSearch: true, offline });
  await Promise.all([save("a"), save("b")]);
  await save("b", true);
  assert.deepEqual(
    (await call("webSites")).map((x) => [x.id, x.offline]),
    [
      ["a", false],
      ["b", true],
    ],
  );
  assert.equal(storage.metadata.siteHostMap["one.example"], "a");
  await assert.rejects(save("constructor"));
  assert.deepEqual(await call("webImportCookies", { siteId: "a", cookies: "test=value" }), { count: 1 });

  const cfg = { address: "https://cloud.example/prefix", uuid: "test-key", password: "test-only" };
  assert.deepEqual(await call("webCloudConfig", cfg), { ok: true });
  const cookie_data = {
    all: [
      { domain: ".one.example", name: "sid", value: "synthetic" },
      { domain: "unconfigured.example", name: "ignore", value: "other" },
    ],
  };
  const key = md5Hex(cfg.uuid + "-" + cfg.password).slice(0, 16);
  const encrypted = aesEncryptOpenSsl(JSON.stringify({ cookie_data }), key);
  t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(url.href, "https://cloud.example/prefix/get/test-key");
    assert.equal(options.credentials, "omit");
    return Response.json({ encrypted });
  });
  assert.deepEqual(await call("webCloudSync"), { count: 1 });
  assert.deepEqual(
    written.map((x) => [x.url, x.name]),
    [
      ["https://one.example", "test"],
      ["https://one.example", "sid"],
    ],
  );
  assert.equal(call("webGetCookies"), undefined);
});
