import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Load the production service worker handlers with a fresh profile and a small
// site index. Only the Chrome/extension messaging boundaries are replaced.
const shared = new URL("../src/entries/shared/metadataDefaults.ts", import.meta.url).href;
const cryptoModule = new URL("../src/packages/utils/crypto.ts", import.meta.url).href;
const source = (code) => "data:text/javascript," + encodeURIComponent(code);
const aliases = new Map([
  ["@ptd/utils/crypto.ts", cryptoModule],
  ["@/shared/metadataDefaults.ts", shared],
  [
    "@ptd/site/metadataIndex",
    source(`export const siteMetadataIndex = {
    a:{name:"First",urls:["https://one.example/"],hasSearch:true},
    b:{name:"Second",urls:["https://two.example/"],hasSearch:true},
    retired:{name:"Retired",urls:["https://old.example/"],isDead:true}
  };`),
  ],
  ["@/messages.ts", source("export async function sendMessage() {return {sortIndex:100}}")],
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
    if (aliases.has(specifier)) return { url: aliases.get(specifier), shortCircuit: true };
    return next(specifier, context);
  },
});
const { dispatchWebMethod: call } = await import("../src/entries/background/utils/webBridge.ts");
const { md5Hex, aesEncryptOpenSsl } = await import(cryptoModule);
hooks.deregister();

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
    ["a", "b"],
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
