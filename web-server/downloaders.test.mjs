import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { chunkBytes } from "./downloader-model.mjs";
import { dispatchDownloader, sendMetainfo } from "./downloaders.mjs";
import { SearchHandles, scopedUrl, siteOrigins } from "./torrent-scope.mjs";

const client = {
  id: "test_client",
  type: "qBittorrent",
  name: "Test",
  enabled: true,
  address: "http://client.invalid",
  username: "fixture-user",
  password: "fixture-password",
};
const site = "example";
const handle = () => crypto.randomUUID();
async function fakeServer(t, respond) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const received = { url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
    requests.push(received);
    respond(received, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
      }),
  );
  return { requests, address: "http://127.0.0.1:" + server.address().port };
}

function fakeBridge(config, file) {
  const transfer = handle();
  return async () => async (method, args) => {
    if (method === "webPrepareTorrent") return { client: config, size: file.length, transfer };
    assert.equal(method, "webTorrentChunk");
    assert.equal(args.transfer, transfer);
    return { data: file.subarray(args.index * chunkBytes, (args.index + 1) * chunkBytes).toString("base64") };
  };
}

test("qBittorrent logs in, sends a multi-frame file, excludes site URLs and does not resubmit", async (t) => {
  const remote = await fakeServer(t, ({ url }, res) => {
    if (url.endsWith("/auth/login")) res.setHeader("Set-Cookie", ["SID=mock-session; HttpOnly", "other=ignored"]);
    res.end("Ok.");
  });
  const bytes = Buffer.alloc(chunkBytes * 2 + 10, 97);
  const body = { siteId: site, handle: handle(), downloaderId: client.id };
  const call = fakeBridge(
    { ...client, address: remote.address + "/proxy", autoStart: false, uploadSpeedLimit: 1.5 },
    bytes,
  );
  assert.deepEqual(await dispatchDownloader("POST /api/downloaders/send", body, call), { ok: true, duplicate: false });
  assert.deepEqual(await dispatchDownloader("POST /api/downloaders/send", body, call), { ok: true, duplicate: true });
  const [login, add] = remote.requests;
  assert.equal(remote.requests.length, 2);
  assert.equal(login.url, "/proxy/api/v2/auth/login");
  assert.equal(new URLSearchParams(login.body.toString()).get("password"), client.password);
  assert.equal(add.url, "/proxy/api/v2/torrents/add");
  assert.equal(add.headers.cookie, "SID=mock-session");
  assert.equal(add.headers.origin, remote.address);
  assert.ok(add.body.includes(bytes));
  assert.match(add.body.toString(), /name="torrents"/);
  assert.match(add.body.toString(), /name="paused"\r\n\r\ntrue/);
  assert.match(add.body.toString(), /name="stopped"\r\n\r\ntrue/);
  assert.match(add.body.toString(), /name="upLimit"\r\n\r\n1572864/);
  assert.ok(!add.body.includes('name="urls"') && !add.body.includes(client.password));
});

test("qBittorrent 5.2 accepts port-scoped login cookies and JSON add confirmations", async (t) => {
  const remote = await fakeServer(t, ({ url }, res) => {
    if (url.endsWith("/auth/login")) {
      res.writeHead(204, { "Set-Cookie": "QBT_SID_8080=fixture-session; HttpOnly" });
      res.end();
    } else {
      res.end(JSON.stringify({ success_count: 1, failure_count: 0, pending_count: 0 }));
    }
  });
  const result = await sendMetainfo({ ...client, address: remote.address }, Buffer.from("fixture"));
  assert.equal(result.ok, true);
  assert.equal(remote.requests[1].headers.cookie, "QBT_SID_8080=fixture-session");
});

test("Transmission sends just metainfo, handles one 409 and reports duplicates", async (t) => {
  const remote = await fakeServer(t, ({ headers }, res) => {
    if (!headers["x-transmission-session-id"]) {
      res.writeHead(409, { "X-Transmission-Session-Id": "fixture-session" });
      res.end();
      return;
    }
    res.end(JSON.stringify({ result: "success", arguments: { "torrent-duplicate": { id: 13 } } }));
  });
  const bytes = Buffer.from("fixture-bencode");
  const result = await sendMetainfo(
    { ...client, type: "Transmission", address: remote.address + "/rpc", autoStart: false },
    bytes,
  );
  assert.equal(result.duplicate, true);
  assert.equal(remote.requests.length, 2);
  for (const { headers, body, url } of remote.requests) {
    assert.equal(url, "/rpc");
    assert.equal(
      headers.authorization,
      "Basic " + Buffer.from(client.username + ":" + client.password).toString("base64"),
    );
    assert.equal(headers.cookie, undefined);
    assert.deepEqual(JSON.parse(body), {
      method: "torrent-add",
      arguments: { metainfo: bytes.toString("base64"), paused: true },
    });
  }
});

test("downloaders never follow redirects or retry an unconfirmed delivery", async (t) => {
  let targetHits = 0;
  const other = await fakeServer(t, (_, res) => {
    targetHits++;
    res.end("Ok.");
  });
  const redirector = await fakeServer(t, (_, res) => {
    res.writeHead(307, { Location: other.address });
    res.end();
  });
  const local = { ...client, username: "", password: "qbt_fixture", address: redirector.address };
  const body = { siteId: site, handle: handle(), downloaderId: client.id };
  const call = fakeBridge(local, Buffer.from("fixture-bencode"));
  for (let i = 0; i < 2; i++) {
    await assert.rejects(dispatchDownloader("POST /api/downloaders/send", body, call), { status: 504 });
  }
  assert.equal(redirector.requests.length, 1);
  assert.equal(targetHits, 0);
});

test("search capabilities expire, cannot cross sites and retain only scoped data", () => {
  const base = "https://a.example/";
  const item = {
    title: "Fixture",
    site,
    id: 42,
    url: base + "details.php?id=42&secret=token",
    link: base + "get?secret=token",
  };
  const cache = new SearchHandles(1);
  const row = cache.project(site, [base], [item])[0];
  assert.equal(JSON.stringify(row).includes("token"), false);
  assert.equal(cache.get(site, row.downloadHandle).link, item.link);
  assert.equal(cache.get("elsewhere", row.downloadHandle), undefined);
  assert.equal(
    cache.project(site, [base], [{ ...item, link: "https://bad.example/file" }])[0].downloadHandle,
    undefined,
  );
  cache.project(site, [base], [item]);
  assert.equal(cache.get(site, row.downloadHandle), undefined);
  const expired = new SearchHandles(1, 0);
  const expiredRow = expired.project(site, [base], [item])[0];
  assert.equal(expired.get(site, expiredRow.downloadHandle), undefined);
  const origins = siteOrigins("piggo", ["https://piggo.me"]);
  assert.ok(origins.has("https://api.piggo.me"));
  assert.throws(() => scopedUrl("https://other.piggo.me/anything", base, origins));
  assert.throws(() => scopedUrl("https://test@api.piggo.me/anything", base, origins));
});

test("HTTP management never returns login fields and send rejects request overrides", async () => {
  const connect = async () => async () => [client];
  const list = await dispatchDownloader("GET /api/downloaders", {}, connect);
  assert.equal(list[0].hasPassword, true);
  assert.ok(!JSON.stringify(list).includes(client.password) && !JSON.stringify(list).includes(client.username));
  const send = { siteId: site, handle: handle(), downloaderId: client.id };
  for (const bad of [
    { ...send, url: "http://example.invalid/" },
    { ...send, request: {} },
    { ...send, handle: "outside" },
    { ...send, siteId: "__proto__" },
  ]) {
    await assert.rejects(dispatchDownloader("POST /api/downloaders/send", bad, connect), { status: 400 });
  }
  for (const address of ["https://user:password@test.invalid/", "http://x.invalid/?token=q", "file:///example"]) {
    const { id, ...edit } = client;
    await assert.rejects(dispatchDownloader("POST /api/downloaders", { ...edit, address }, connect), { status: 400 });
  }
});
