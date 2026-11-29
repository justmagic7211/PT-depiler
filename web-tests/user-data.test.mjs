import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { userData } from "../web-server/user-data.mjs";

// Run the real offscreen refresh queue and persistence code. The only network-facing seam
// is the site instance, which returns deterministic results without contacting any site.
const source = (code) => "data:text/javascript," + encodeURIComponent(code);
const base = await readFile(new URL("../src/packages/site/types/base.ts", import.meta.url), "utf8");
const enumModule = source(stripTypeScriptTypes(base, { mode: "transform" }));
const listeners = new Map();
const siteIndex = {
  alpha: { type: "private", hasUserInfo: true },
  beta: { type: "private", hasUserInfo: true },
  offline: { type: "private", hasUserInfo: true },
  disabled: { type: "private", hasUserInfo: true },
  public: { type: "public" },
};
let profile, fresh, calls;
async function read(key) {
  return JSON.parse(await readFile(profile, "utf8"))[key];
}
async function write(key, value) {
  const data = JSON.parse(await readFile(profile, "utf8"));
  data[key] = value;
  await writeFile(profile, JSON.stringify(data));
}
globalThis.userDataFixture = {
  onMessage(method, fn) {
    listeners.set(method, fn);
  },
  read,
  async sendMessage(method, data) {
    if (method === "getExtStorage") return read(data);
    if (method === "setExtStorage") return write(data.key, data.value);
    if (method === "checkAndExtendCookies") return;
    return listeners.get(method)({ data });
  },
  async getSiteInstance(id) {
    calls.push(id);
    return {
      url: "https://example.invalid",
      allowQueryUserInfo: true,
      async getUserInfoResult() {
        return fresh(id);
      },
    };
  },
};
const sources = {
  "@/messages.ts":
    "export const { onMessage, sendMessage } = globalThis.userDataFixture; export const USER_INFO_QUEUE_CANCELLED = 'cancelled';",
  "@/storage.ts": "export const extStorage = {getItem: globalThis.userDataFixture.read};",
  "@ptd/site/metadataIndex": "export const siteMetadataIndex = " + JSON.stringify(siteIndex),
  "./logger.ts": "export function logger(){}",
  "./site.ts": "export const { getSiteInstance } = globalThis.userDataFixture;",
};
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === "@ptd/site" || id === "@ptd/site/types/base") return { url: enumModule, shortCircuit: true };
    if (Object.hasOwn(sources, id)) return { url: source(sources[id]), shortCircuit: true };
    return next(id, context);
  },
});
const { webUserData, webRefreshUserData } = await import("../src/entries/background/utils/webUserData.ts");
await import("../src/entries/offscreen/utils/userInfo.ts");
hooks.deregister();

const bridge = (method, args) => ({ webUserData, webRefreshUserData })[method](args);
const firstTime = Date.UTC(2026, 0, 12, 10);
const recorded = {
  site: "alpha",
  status: 3,
  updateAt: firstTime,
  uploaded: 12,
  downloaded: 4,
  seeding: 0,
  passkey: "fixture-secret",
  response: { url: "https://example.invalid/token/fixture-secret" },
  id: 123,
};
test("uses the upstream queue and profile history, retains successful values after a failure, and skips inactive sites", async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), "ptd-stats-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  profile = path.join(temp, "profile.json");
  await writeFile(
    profile,
    JSON.stringify({
      metadata: {
        sites: {
          alpha: {},
          beta: {},
          offline: { isOffline: true },
          disabled: { allowQueryUserInfo: false },
          public: {},
        },
      },
    }),
  );
  calls = [];
  fresh = (id) => (id === "alpha" ? recorded : { site: id, status: 7, updateAt: firstTime, passkey: "fixture-secret" });
  const initial = await userData(bridge);
  assert.deepEqual(
    initial.sites.map((site) => site.status),
    ["empty", "empty", "offline", "disabled", "unsupported"],
  );
  assert.deepEqual(calls, []);
  const refreshed = await userData(bridge, {});
  const expected = {
    siteId: "alpha",
    status: "ok",
    uploaded: 12,
    downloaded: 4,
    ratio: 3,
    seeding: 0,
    updatedAt: firstTime,
  };
  assert.deepEqual(refreshed.sites[0], expected);
  assert.equal(refreshed.sites[1].status, "needLogin");
  assert.deepEqual(calls, ["alpha", "beta"]);
  assert.ok(!JSON.stringify(refreshed).includes("fixture-secret"));
  assert.equal(Object.values((await read("userInfo")).alpha).length, 1);

  // A second successful update the same day overwrites the stored day with an exact newer timestamp.
  fresh = () => ({ ...recorded, updateAt: firstTime + 1000, downloaded: 0 });
  const latest = { ...expected, updatedAt: firstTime + 1000, downloaded: 0, ratio: -1 };
  assert.deepEqual((await userData(bridge, { siteId: "alpha" })).sites, [latest]);
  fresh = () => ({ site: "alpha", updateAt: firstTime + 2000, status: 9, uploaded: 99, response: "fixture-secret" });
  const failed = { ...latest, status: "needInput" };
  assert.deepEqual((await userData(bridge, { siteId: "alpha" })).sites, [failed]);
  const reopened = (method, args) => bridge(method, args);
  assert.deepEqual((await userData(reopened)).sites[0], failed);
  fresh = () => {
    throw new Error("fixture-secret");
  };
  assert.deepEqual((await userData(bridge, { siteId: "alpha" })).sites[0], { ...latest, status: "failed" });
  await assert.rejects(webRefreshUserData({ siteId: "other" }));
});

test("HTTP projection rejects arbitrary payloads and strips malicious bridge fields and values", async () => {
  const record = {
    siteId: "alpha",
    status: "ok",
    uploaded: 0,
    downloaded: "fixture-secret",
    ratio: Infinity,
    updatedAt: 1e16,
    seeding: 1.5,
    credentials: "fixture-secret",
  };
  for (const body of [null, [], { siteId: "alpha", url: "x" }, { siteId: 2 }, { siteId: "unknown" }]) {
    await assert.rejects(
      userData(async () => [record], body),
      (err) => err.status === 400,
    );
  }
  const call = async (method) => (method === "webUserData" ? [record] : { ...record, siteId: "another" });
  assert.deepEqual((await userData(call)).sites[0], {
    siteId: "alpha",
    status: "ok",
    uploaded: 0,
    downloaded: null,
    ratio: null,
    seeding: null,
    updatedAt: null,
  });
  assert.equal((await userData(call, { siteId: "alpha" })).sites[0].status, "failed");
});
