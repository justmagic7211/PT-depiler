import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createBridge, ipcAddress, requestHost } from "./bridge.mjs";
import { createWebServer } from "./main.mjs";

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ptd-web-"));
  const id = randomUUID();
  const address = ipcAddress(id, directory);
  await writeFile(path.join(directory, id + ".json"), JSON.stringify({ instanceId: id, socketPath: "ignored" }));
  await writeFile(path.join(directory, "index.html"), "<!doctype html><title>PTD</title>");
  const calls = [];
  const handle = randomUUID();
  const rows = [{ id: "one", allowSearch: true }, { id: "two", allowSearch: true }, { id: "offline", offline: true }];
  const bridge = net.createServer((socket) => {
    let line = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      line += chunk;
      if (!line.endsWith("\n")) return;
      const { method, params, id } = JSON.parse(line);
      calls.push({ method, params });
      let result;
      let error;
      if (method === "webSites") result = rows.map((row) => ({
        ...row, name: row.id, secret: "private-marker",
        configuredFields: ["passkey", "private-marker"], inputSetting: { passkey: "private-marker" },
      }));
      else if (method === "webCatalog") result = rows.map((row) => ({
        ...row, hosts: ["example.invalid"],
        inputFields: [
          { name: row.id === "one" ? "passkey" : "apiKey", label: "Key", hint: "Account settings", required: true, value: "private-marker" },
          { name: "constructor", label: "unsafe" },
        ],
      }));
      else if (method === "webSaveSite" && params.inputSetting?.passkey === "reject-private-marker") {
        error = { code: "EXTENSION_ERROR", message: params.inputSetting.passkey };
      }
      else if (method === "webSearchTorrents" && params.siteId === "one") result = {
        status: 3, data: [{
          id: 345, title: "A", size: 1024, downloadHandle: handle, link: "private-marker", url: "https://example.invalid/details.php?id=345&passkey=private-marker",
        }, { id: 789, title: "B", url: "https://other.invalid/torrents/2" }],
      };
      else if (method === "webSearchTorrents") error = { code: "EXTENSION_ERROR", message: "private-marker" };
      else if (method === "webPrepareTorrent") result = { error: "client" };
      else if (method === "webImportCookies" || method === "webCloudSync") result = { count: 2 };
      else result = { ok: true };
      socket.end(JSON.stringify({ type: "response", id, result, error }) + "\n");
    });
  });
  bridge.listen(address);
  await once(bridge, "listening");
  const service = createWebServer({ password: "test-only", directory, connect: createBridge({ directory }) });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const base = "http://127.0.0.1:" + service.address().port;
  t.after(async () => {
    service.closeAllConnections();
    await Promise.all([service, bridge].map((server) => new Promise((resolve) => server.close(resolve))));
    await rm(directory, { recursive: true, force: true });
  });
  let csrf, cookie;
  function request(url, data, extra = {}) {
    return fetch(base + url, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        origin: base, "content-type": "application/json", ...(cookie && { cookie, "x-csrf-token": csrf }), ...extra,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  }
  async function login() {
    const res = await request("/api/login", { password: "test-only" });
    assert.equal(res.status, 200);
    cookie = res.headers.get("set-cookie").split(";")[0];
    csrf = (await res.json()).csrf;
  }
  return { request, login, calls, bridge, directory, address };
}

test("service refuses startup without a password", () => {
  const entry = fileURLToPath(new URL("main.mjs", import.meta.url));
  const res = spawnSync(process.execPath, [entry], { env: { ...process.env, PTD_ADMIN_PASSWORD: "" }, encoding: "utf8" });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /PTD_ADMIN_PASSWORD/);
});

test("static entry, authentication, origin, CSRF, explicit bridge actions and logout", async (t) => {
  const { request, login, calls } = await fixture(t);
  assert.match(await (await request("/")).text(), /PTD/);
  assert.equal((await request("/api/catalog")).status, 401);
  assert.equal((await request("/api/login", { password: "wrong" })).status, 401);
  await login();
  assert.equal((await (await request("/api/status")).json()).connected, true);
  const params = { siteId: "one", cookies: "sid=test-only" };
  assert.equal((await request("/api/cookies", params, { "x-csrf-token": "wrong" })).status, 403);
  assert.equal((await request("/api/cookies", params, { origin: "https://other.invalid" })).status, 403);
  assert.deepEqual(await (await request("/api/cookies", { ...params, url: "https://other.invalid" })).json(), { count: 2 });
  assert.deepEqual(calls.filter((c) => c.method === "webImportCookies"), [{ method: "webImportCookies", params }]);
  assert.equal((await request("/api/message", { method: "getAllCookies" })).status, 404);
  assert.deepEqual(await (await request("/api/logout", {})).json(), { authenticated: false });
  assert.equal((await request("/api/sites")).status, 401);
});

test("aggregate filters offline sites, preserves partial results and removes tokens", async (t) => {
  const { request, login, calls } = await fixture(t);
  await login();
  const res = await request("/api/search", { keyword: "test", searchEntry: { url: "ignored" } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(JSON.stringify(body).includes("private-marker"), false);
  assert.deepEqual(body.sites, [{ siteId: "one", status: "success", count: 2 }, { siteId: "two", status: "bridgeError", count: 0 }]);
  assert.equal(body.results[0].detailUrl, "https://example.invalid/details.php?id=345");
  assert.equal(body.results[1].detailUrl, "");
  assert.deepEqual(calls.filter((c) => c.method === "webSearchTorrents").map((c) => c.params).sort((a,b) => a.siteId.localeCompare(b.siteId)), [
    { siteId: "one", keyword: "test" }, { siteId: "two", keyword: "test" },
  ]);
  assert.equal((await request("/api/search", { keyword: "t", siteIds: ["offline"] })).status, 400);
});

test("only the session and site that returned a search result can submit it", async (t) => {
  const { request, login, calls } = await fixture(t);
  await login();
  const { results } = await (await request("/api/search", { keyword: "test", siteIds: ["one"] })).json();
  const handle = results[0].downloadHandle;
  const send = (siteId, value) => request("/api/downloaders/send", { siteId, handle: value, downloaderId: "fixture" });
  assert.equal((await send("one", handle)).status, 409); // Reaches the fixture's disabled client.
  const prepare = calls.filter((call) => call.method === "webPrepareTorrent");
  assert.equal(prepare.length, 1);
  assert.equal((await send("one", prepare[0].params.handle)).status, 410);
  assert.equal((await send("two", handle)).status, 410);
  await request("/api/logout", {});
  await login();
  assert.equal((await send("one", handle)).status, 410);
  assert.equal(calls.filter((call) => call.method === "webPrepareTorrent").length, 1);
});

test("site credentials are write-only, declared per site, and merged only when submitted", async (t) => {
  const { request, login, calls } = await fixture(t);
  await login();
  const catalog = await (await request("/api/catalog")).json();
  assert.deepEqual(catalog[0].inputFields, [{ name: "passkey", label: "Key", hint: "Account settings", required: true }]);
  const sites = await (await request("/api/sites")).json();
  assert.deepEqual(sites.map((site) => site.configuredFields), [["passkey"], [], []]);
  assert.equal(JSON.stringify([catalog, sites]).includes("private-marker"), false);
  const base = { siteId: "one", allowSearch: true, offline: false };
  for (const inputSetting of [
    { apiKey: "private-marker" }, { ["__proto__"]: "private-marker" }, { constructor: "private-marker" },
    { passkey: "  " }, { passkey: [] }, { passkey: "private-marker\r" }, { passkey: "private-marker\u0081" },
    { passkey: "界".repeat(1366) }, [], null,
  ]) {
    const rejected = await request("/api/sites", { ...base, inputSetting });
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.text()).includes("private-marker"), false);
  }
  assert.equal(calls.filter((c) => c.method === "webSaveSite").length, 0);
  assert.deepEqual(await (await request("/api/sites", base)).json(), { ok: true });
  assert.deepEqual(calls.at(-1).params, base);
  const edit = { ...base, inputSetting: { passkey: "new-private-marker" } };
  assert.deepEqual(await (await request("/api/sites", edit)).json(), { ok: true });
  assert.deepEqual(calls.at(-1), { method: "webSaveSite", params: edit });
  const failed = await request("/api/sites", { ...base, inputSetting: { passkey: "reject-private-marker" } });
  assert.equal(failed.status, 503);
  assert.equal((await failed.text()).includes("private-marker"), false);
});

test("IPC discovery reports a stale registration and timeout", async (t) => {
  const { directory } = await fixture(t);
  const id = randomUUID();
  await writeFile(path.join(directory, id + ".json"), JSON.stringify({ instanceId: id }));
  await assert.rejects(createBridge({ directory, instanceId: id }), /未连接/);
  const address = ipcAddress(id, directory);
  const server = net.createServer((s) => s.resume());
  server.listen(address);
  await once(server, "listening");
  try {
    await assert.rejects(createBridge({ directory }), /多个/);
    await assert.rejects(requestHost(address, "webSites", null, 80), /超时/);
  } finally { await new Promise((resolve) => server.close(resolve)); }
  assert.equal(ipcAddress(id, directory, "win32"), "\\\\.\\pipe\\ptd-" + id);
});
