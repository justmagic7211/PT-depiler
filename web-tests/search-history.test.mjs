import assert from "node:assert/strict";
import test from "node:test";
import { webSearchHistoryMethods } from "../src/entries/background/utils/webSearchHistory.ts";
import { dispatchSearchHistory, recordSearchHistory } from "../web-server/search-history.mjs";
import { publicHistory } from "../web-server/search-history-model.mjs";

const listRoute = "GET /api/history/search";
const removeRoute = "POST /api/history/search/remove";
function profile(t) {
  const storage = { metadata: { snapshots: { untouched: true } } };
  const local = {
    async get(key) {
      return { [key]: structuredClone(storage[key]) };
    },
    async set(fields) {
      Object.assign(storage, structuredClone(fields));
    },
    async remove(key) {
      delete storage[key];
    },
  };
  const oldChrome = globalThis.chrome;
  globalThis.chrome = { storage: { local } };
  t.after(() => {
    if (oldChrome) globalThis.chrome = oldChrome;
    else delete globalThis.chrome;
  });
  const methods = new Map(webSearchHistoryMethods);
  const call = (method, args = {}) => methods.get(method)(args);
  const dispatch = (route, body = {}) => dispatchSearchHistory(route, body, async () => call);
  return { storage, call, dispatch };
}

test("persists only accepted keywords and scopes, deduplicates repeats and preserves dynamic all-sites", async (t) => {
  const { storage, call, dispatch } = profile(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1700000000000 });
  await recordSearchHistory(call, "  山海  ", ["b", "a", "b"]);
  const [first] = (await dispatch(listRoute)).items;
  assert.deepEqual(first.siteIds, ["a", "b"]);
  assert.equal(first.keyword, "山海");
  await recordSearchHistory(call, "山海", null);
  t.mock.timers.tick(2000);
  await recordSearchHistory(call, "山海", ["a", "b"]);
  await recordSearchHistory(call, " ", null);
  await recordSearchHistory(call, "No targets", []);
  await recordSearchHistory(call, "https://tracker.example/download?passkey=fixture-secret", null);
  await recordSearchHistory(call, "Cookie: sid=fixture-secret", null);
  const { items } = await dispatch(listRoute);
  assert.equal(items.length, 2);
  assert.equal(items[0].id, first.id);
  assert.equal(items[0].updatedAt, first.updatedAt + 2000);
  assert.equal(items[1].siteIds, null);
  assert.deepEqual(Object.keys(items[0]).sort(), ["id", "keyword", "siteIds", "updatedAt"]);
  assert.ok(!JSON.stringify(storage).includes("fixture-secret"));
  await recordSearchHistory(
    async () => {
      throw Error("fixture");
    },
    "still search",
    null,
  );
});

test("retention, removal of selected IDs, and explicit clear never touch result snapshots", async (t) => {
  const { storage, call, dispatch } = profile(t);
  for (let i = 1; i <= 104; i++) await recordSearchHistory(call, "term " + i, null);
  const { items } = await dispatch(listRoute);
  assert.equal(items.length, 100);
  assert.equal(items[0].keyword, "term 104");
  await dispatch(removeRoute, { ids: [items[3].id] });
  await dispatch(removeRoute, { ids: [items[3].id, items[2].id, items[1].id] });
  assert.equal((await dispatch(listRoute)).items.length, 97);
  for (const invalid of [
    {},
    { ids: [] },
    { clear: false },
    { ids: [items[0].id], clear: true },
    { ids: ["keyword"] },
  ]) {
    await assert.rejects(dispatch(removeRoute, invalid), (e) => e.status === 400);
  }
  await dispatch(removeRoute, { clear: true });
  assert.deepEqual((await dispatch(listRoute)).items, []);
  assert.deepEqual(storage.metadata, { snapshots: { untouched: true } });
});

test("unexpected bridge fields and sensitive keywords cannot cross the HTTP boundary", async () => {
  const first = {
    id: crypto.randomUUID(),
    keyword: "Normal query",
    siteIds: null,
    updatedAt: 1700000000000,
    passkey: "fixture-secret",
    data: [{ url: "https://fixture.invalid/?passkey=fixture-secret" }],
  };
  const raw = [first, { ...first, id: crypto.randomUUID(), keyword: "Authorization: Bearer fixture-secret" }];
  const { items } = await dispatchSearchHistory(listRoute, {}, async () => async () => raw);
  assert.equal(items.length, 1);
  assert.equal(items[0].keyword, "Normal query");
  assert.ok(!JSON.stringify(items).includes("fixture-secret"));
});

test("large explicit scopes remain intact and the complete list fits in a native-host frame", () => {
  const scope = Array.from({ length: 512 }, (_, i) => ("site" + i).padEnd(90, "x"));
  const history = Array.from({ length: 100 }, (_, i) => ({
    id: crypto.randomUUID(), keyword: "测试 " + i, siteIds: scope, updatedAt: Date.now(),
  }));
  const list = publicHistory(history);
  assert.ok(list.length > 0 && list.length < history.length);
  assert.ok(Buffer.byteLength(JSON.stringify(list)) < 512 * 1024);
  assert.ok(list.every((row) => row.siteIds.length === 512));
});
