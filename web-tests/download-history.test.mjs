import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { dispatchDownloadHistory } from "../web-server/download-history.mjs";
import { dispatchDownloader } from "../web-server/downloaders.mjs";

const mocks = new Map([
  ["./offscreen.ts", "export async function setupOffscreenDocument() {}"],
  [
    "@/storage.ts",
    "export const extStorage={getItem:async key=>structuredClone(globalThis.historyProfile[key]),setItem:async(key,val)=>{globalThis.historyProfile[key]=structuredClone(val)}}",
  ],
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return mocks.has(specifier)
      ? { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks.get(specifier)) }
      : next(specifier, context);
  },
});
const { reserveDownloadHistory, webDownloadHistory } =
  await import("../src/entries/background/utils/webDownloadHistory.ts");
hooks.deregister();

test("native history honors the extension setting and never stores a reusable action handle", async () => {
  globalThis.historyProfile = {
    config: { anotherSetting: true, download: { localDownloadMethod: "browser" } },
    metadata: {},
  };
  const request = crypto.randomUUID();
  const messages = [];
  globalThis.chrome = {
    runtime: {
      async sendMessage(msg) {
        messages.push(msg);
        return { receipt: crypto.randomUUID() };
      },
    },
  };
  await webDownloadHistory({ action: "setting", enabled: false });
  assert.deepEqual(await reserveDownloadHistory("site", request, "client", "Client", "Title"), {});
  assert.equal(messages.length, 0);
  await webDownloadHistory({ action: "setting", enabled: true });
  assert.deepEqual(globalThis.historyProfile.config, {
    anotherSetting: true,
    download: { saveDownloadHistory: true, localDownloadMethod: "browser" },
  });
  assert.ok((await reserveDownloadHistory("site", request, "client", "Client", "Title")).receipt);
  assert.match(messages[0].data.operation, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(messages).includes(request));
  await assert.rejects(webDownloadHistory({ action: "finish", receipt: request, status: "sent", url: "unsafe" }));
});

const native = {
  id: "n:7",
  time: 1650000000000,
  siteId: "site",
  downloaderId: "local",
  downloaderName: "",
  title: "Legacy title",
  status: "completed",
};

test("HTTP history projects legacy rows, validates cursors, batches, clear and settings", async () => {
  const rows = [];
  const fake = async () => async (method, args) => {
    assert.equal(method, "webDownloadHistory");
    rows.push(args);
    if (args.action === "list")
      return {
        enabled: true,
        items: [{ ...native, torrent: { link: "secret" }, request: "secret", errorMessage: "secret" }],
        next: { time: native.time, id: native.id },
      };
    if (args.action === "setting") return { enabled: args.enabled };
    return { count: 1 };
  };
  const page = await dispatchDownloadHistory("GET /api/history/download", {}, fake);
  assert.deepEqual(page.items, [native]);
  await dispatchDownloadHistory("POST /api/history/download/page", { cursor: page.next }, fake);
  assert.deepEqual(rows.at(-1), { action: "list", cursor: { time: native.time, id: native.id } });
  assert.deepEqual(await dispatchDownloadHistory("POST /api/history/download/remove", { ids: ["n:7", "n:7"] }, fake), {
    count: 1,
  });
  assert.deepEqual(rows.at(-1), { action: "remove", ids: ["n:7"] });
  await dispatchDownloadHistory("POST /api/history/download/remove", { all: true }, fake);
  assert.deepEqual(await dispatchDownloadHistory("POST /api/history/download/setting", { enabled: false }, fake), {
    enabled: false,
  });
  for (const input of [
    { ids: [] },
    { ids: ["n:0"] },
    { ids: ["w:123"] },
    { all: true, ids: ["n:7"] },
    { action: "finish", status: "sent" },
  ]) {
    await assert.rejects(dispatchDownloadHistory("POST /api/history/download/remove", input, fake), { status: 400 });
  }
  await assert.rejects(
    dispatchDownloadHistory("POST /api/history/download/page", { cursor: { id: native.id, time: -1 } }, fake),
    { status: 400 },
  );
});

function fixture(t, reply, saveReceipt = true) {
  const record = crypto.randomUUID();
  const transfer = crypto.randomUUID();
  const handle = crypto.randomUUID();
  const outcomes = [];
  let sends = 0;
  t.mock.method(globalThis, "fetch", async () => {
    sends++;
    return reply();
  });
  const connect = async () => async (method, args) => {
    if (method === "webPrepareTorrent")
      return {
        receipt: record,
        transfer,
        size: 3,
        client: {
          id: "client",
          type: "qBittorrent",
          name: "Fixture",
          address: "https://client.invalid",
          enabled: true,
        },
      };
    if (method === "webTorrentChunk") return { data: "YWJj" };
    assert.equal(method, "webDownloadHistory");
    assert.equal(args.action, "finish");
    assert.equal(args.receipt, record);
    outcomes.push(args.status);
    if (!saveReceipt) throw new Error("offline");
    return { ok: true };
  };
  return {
    send: () =>
      dispatchDownloader("POST /api/downloaders/send", { siteId: "site", handle, downloaderId: "client" }, connect),
    outcomes,
    sends: () => sends,
  };
}
test("confirmed delivery survives a history write failure and is not submitted again", async (t) => {
  const client = fixture(t, () => new Response("Ok."), false);
  assert.deepEqual(await client.send(), { ok: true, duplicate: false, historySaved: false });
  assert.deepEqual(await client.send(), { ok: true, duplicate: true });
  assert.deepEqual(client.outcomes, ["sent"]);
  assert.equal(client.sends(), 1);
});
test("an unconfirmed send is recorded once and cannot automatically resubmit", async (t) => {
  const client = fixture(t, () => {
    throw new Error("network disconnected");
  });
  await assert.rejects(client.send(), { status: 504 });
  await assert.rejects(client.send(), { status: 504 });
  assert.deepEqual(client.outcomes, ["unknown"]);
  assert.equal(client.sends(), 1);
});
test("a rejection is recorded as failed and may be retried explicitly", async (t) => {
  const client = fixture(t, () => new Response("Fails."));
  await assert.rejects(client.send(), { status: 502 });
  await assert.rejects(client.send(), { status: 502 });
  assert.deepEqual(client.outcomes, ["failed", "failed"]);
  assert.equal(client.sends(), 2);
});
