import assert from "node:assert/strict";
import { once } from "node:events";
import { registerHooks } from "node:module";
import test from "node:test";
import { createWebServer } from "../web-server/main.mjs";
import { dispatchBackup } from "../web-server/backup.mjs";

const dataModule = (code) => "data:text/javascript," + encodeURIComponent(code);
const catalog = {
  custom: {
    name: "Existing",
    urls: ["https://one.example/"],
    hasSearch: true,
    inputFields: [{ name: "key", required: true }],
  },
  fresh: {
    name: "Fresh",
    urls: ["https://two.example/"],
    trackerUrls: ["udp://tracker.example:3333/announce"],
    hasSearch: true,
    inputFields: [{ name: "token", required: true }],
  },
  extra: { name: "Extra", urls: ["https://extra.example/"] },
  retired: { name: "Retired", urls: ["https://retired.example/"], isDead: true },
};
const aliases = new Map([
  ["@ptd/site/metadataIndex", dataModule("export const siteMetadataIndex = " + JSON.stringify(catalog))],
  ["@/shared/metadataDefaults.ts", new URL("../src/entries/shared/metadataDefaults.ts", import.meta.url).href],
  ["@/messages.ts", dataModule("export const sendMessage = (...args) => globalThis.backupFixture.defaults(...args)")],
  [
    "@/storage.ts",
    dataModule(
      "export const extStorage = { getItem: (...a) => globalThis.backupFixture.read(...a), setItem: (...a) => globalThis.backupFixture.write(...a) }",
    ),
  ],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return aliases.has(specifier) ? { url: aliases.get(specifier), shortCircuit: true } : next(specifier, context);
  },
});
const { restoreWebSites } = await import("../src/entries/background/utils/webBackup.ts");
hooks.deregister();

const marker = "synthetic-private-marker";
const portable = {
  format: "pt-depiler-web-sites",
  version: 1,
  sites: [
    { id: "custom", allowSearch: true, offline: false },
    { id: "fresh", allowSearch: true, offline: false },
  ],
};
function profile(t) {
  const fixture = {
    state: {
      sites: {
        custom: {
          allowSearch: false,
          isOffline: true,
          url: "https://custom.example/",
          inputSetting: { key: marker },
          merge: { name: "My site" },
        },
        extra: { sortIndex: 7, runtimeSettings: { privateSetting: marker } },
      },
      siteHostMap: { "alias.example": "custom", "extra.example": "extra" },
      siteNameMap: {},
      downloaders: { client: { password: marker } },
      backupServers: { cloud: { password: marker } },
    },
    writes: 0,
    read(key) {
      assert.equal(key, "metadata");
      return structuredClone(this.state);
    },
    async write(key, value) {
      assert.equal(key, "metadata");
      this.state = structuredClone(value);
      this.writes++;
    },
    async defaults(method, { siteId, defaultsOnly }) {
      assert.equal(method, "getSiteUserConfig");
      assert.equal(siteId, "fresh");
      assert.equal(defaultsOnly, true);
      return { sortIndex: 100, timeout: 30000, inputSetting: { token: "" } };
    },
  };
  globalThis.backupFixture = fixture;
  t.after(() => {
    delete globalThis.backupFixture;
  });
  return fixture;
}
const call = async (method, params) => {
  if (method === "webCatalog")
    return Object.keys(catalog)
      .filter((id) => !catalog[id].isDead)
      .map((id) => ({ id }));
  if (method === "webSites")
    return [
      {
        id: "custom",
        allowSearch: true,
        offline: false,
        name: marker,
        configuredFields: [marker],
        inputSetting: { key: marker },
      },
      { id: "fresh", allowSearch: true, offline: false },
    ];
  if (method === "webRestoreSites") return { ...(await restoreWebSites(params)), internal: marker };
  throw new Error("Unexpected native call");
};

test("HTTP export, preview and confirmed merge preserve local secrets and apply mappings in one write", async (t) => {
  const state = profile(t);
  const original = structuredClone(state.state);
  const service = createWebServer({ password: "fixture-password", connect: async () => call });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  t.after(async () => {
    service.closeAllConnections();
    await new Promise((r) => service.close(r));
  });
  const base = "http://127.0.0.1:" + service.address().port + "/api/";
  const header = { "content-type": "application/json" };
  const post = (name, value) => fetch(base + name, { method: "POST", headers: header, body: JSON.stringify(value) });
  assert.equal((await fetch(base + "backup")).status, 401);
  const login = await post("login", { password: "fixture-password" });
  header.cookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await post("backup/restore", portable)).status, 403);
  header["x-csrf-token"] = (await login.json()).csrf;
  const exported = await (await fetch(base + "backup", { headers: header })).json();
  assert.deepEqual(exported, portable);
  const preview = await (await post("backup/preview", exported)).json();
  assert.deepEqual(preview, { total: 2, added: 1, updated: 1, unchanged: 0, needsCredentials: ["fresh"] });
  assert.deepEqual(state.state, original);
  assert.equal(state.writes, 0);
  assert.deepEqual(await (await post("backup/restore", exported)).json(), preview);
  assert.equal(state.writes, 1);
  assert.deepEqual(state.state.sites.custom.inputSetting, { key: marker });
  assert.equal(state.state.sites.custom.allowSearch, true);
  assert.equal(state.state.sites.custom.isOffline, false);
  assert.deepEqual(state.state.sites.fresh, {
    sortIndex: 100,
    timeout: 30000,
    inputSetting: { token: "" },
    allowSearch: false,
    isOffline: false,
  });
  assert.deepEqual(state.state.sites.extra, original.sites.extra);
  assert.deepEqual(state.state.downloaders, original.downloaders);
  assert.deepEqual(state.state.backupServers, original.backupServers);
  assert.deepEqual(state.state.siteNameMap, { custom: "My site", fresh: "Fresh" });
  assert.equal(state.state.siteHostMap["tracker.example:3333"], "fresh");
  assert.equal(state.state.siteHostMap["alias.example"], "custom");
  assert.equal(state.state.siteHostMap["custom.example"], "custom");
  const again = await (await post("backup/restore", exported)).json();
  assert.deepEqual(again, { total: 2, added: 0, updated: 0, unchanged: 2, needsCredentials: ["fresh"] });
  assert.ok(!JSON.stringify([exported, preview, again]).includes(marker));
});

test("schema failures and failed defaults leave the full configuration untouched", async (t) => {
  const state = profile(t);
  const original = structuredClone(state.state);
  const dispatch = (doc) => dispatchBackup("POST", "/api/backup/restore", doc, async () => call);
  for (const doc of [
    { ...portable, version: 2 },
    { ...portable, metadata: {} },
    { ...portable, sites: [portable.sites[0], portable.sites[0]] },
    { ...portable, sites: Array(513).fill(portable.sites[0]) },
    ...[
      { id: "missing" },
      { id: "retired" },
      { id: "constructor" },
      { id: "prototype" },
      { allowSearch: "true" },
      { offline: 0 },
      { url: "https://untrusted.invalid" },
      { cookie: marker },
      { inputSetting: { token: marker } },
      JSON.parse('{"__proto__":{}}'),
    ].map((patch) => ({ ...portable, sites: [portable.sites[0], { ...portable.sites[1], ...patch }] })),
  ]) {
    await assert.rejects(dispatch(doc), { status: 400 });
  }
  await assert.rejects(
    restoreWebSites({ mode: "apply", sites: [portable.sites[0], { ...portable.sites[1], token: marker }] }),
  );
  state.defaults = () => {
    throw new Error("Fixture cannot read defaults");
  };
  await assert.rejects(dispatch(portable));
  assert.equal(state.writes, 0);
  assert.deepEqual(state.state, original);
  assert.deepEqual(await dispatch({ ...portable, sites: [] }), {
    total: 0,
    added: 0,
    updated: 0,
    unchanged: 0,
    needsCredentials: [],
  });
  assert.equal(state.writes, 0);
});

test("oversize backup cannot reach the native restore or disclose an unknown field", async () => {
  const sites = Array.from({ length: 512 }, (_, i) => ({
    id: "site-" + String(i).padStart(95, "0"),
    allowSearch: true,
    offline: false,
  }));
  const oversized = { ...portable, sites };
  assert.ok(Buffer.byteLength(JSON.stringify(oversized)) > 65536);
  const onlyCatalog = async (method) => {
    assert.equal(method, "webCatalog");
    return sites.map(({ id }) => ({ id }));
  };
  await assert.rejects(
    dispatchBackup("POST", "/api/backup/restore", oversized, async () => onlyCatalog),
    {
      status: 413,
    },
  );
});

test("apply rechecks current local credentials and preserves concurrent non-site metadata", async (t) => {
  const fixture = profile(t);
  const input = { mode: "preview", sites: portable.sites };
  assert.equal((await restoreWebSites(input)).updated, 1);
  fixture.defaults = async () => {
    // A separate extension action completes while new-site defaults are being loaded.
    fixture.state.sites.custom.inputSetting = {};
    fixture.state.snapshots = { latest: { id: "saved-elsewhere" } };
    return { sortIndex: 100, inputSetting: { token: "" } };
  };
  const now = await restoreWebSites({ ...input, mode: "apply" });
  assert.deepEqual(now.needsCredentials, ["custom", "fresh"]);
  assert.equal(fixture.state.sites.custom.allowSearch, false);
  assert.deepEqual(fixture.state.snapshots, { latest: { id: "saved-elsewhere" } });
  assert.equal(fixture.writes, 1);
});
