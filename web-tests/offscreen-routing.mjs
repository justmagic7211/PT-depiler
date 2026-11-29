// Run pnpm build:bridge, then PTD_TEST_BROWSER=/path/to/chromium node web-tests/offscreen-routing.mjs.
// Uses headless Chromium with unpacked extensions enabled, Node 22+ and no browser/npm test dependency.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const scratchParent = path.resolve(process.env.PTD_TEST_TMPDIR || tmpdir());
const original = fileURLToPath(new URL("../dist-bridge/", import.meta.url));
const browser =
  process.env.PTD_TEST_BROWSER ||
  ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(existsSync);
assert.ok(browser, "Set PTD_TEST_BROWSER to a Chromium browser that accepts unpacked extensions");
const manifest = JSON.parse(await readFile(path.join(original, "manifest.json"), "utf8"));
const workerPath = manifest.background.service_worker;
const originalCode = await readFile(path.join(original, workerPath));
assert.ok(originalCode.includes("web-torrent-file"), "Rebuild the bridge extension first");
const fixture = "d4:infod6:lengthi1e4:name7:fixture12:piece lengthi16384e6:pieces20:01234567890123456789ee";
const checksum = (input) => createHash("sha256").update(input).digest("hex");
const temporary = await mkdtemp(path.join(scratchParent, "bridge-msg-test-"));
const extension = path.join(temporary, "extension");
const profile = path.join(temporary, "profile");
// A non-forwarding local proxy and a deny-all resolver also isolate browser/extension startup activity.
const proxy = createServer((req, res) => {
  res.writeHead(403);
  res.end();
});
proxy.on("connection", (sock) => sock.on("error", () => sock.destroy()));
proxy.on("connect", (_req, sock) => sock.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"));
let processHandle, exited, cdp;

async function until(check, label, timeout = 15000) {
  for (const end = Date.now() + timeout; Date.now() < end;) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  throw new Error("Timed out waiting for " + label);
}

async function connect(url) {
  const socket = new WebSocket(url);
  await once(socket, "open");
  let id = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    const entry = pending.get(msg.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(msg.id);
    if (msg.error) entry.reject(new Error(entry.method + ": " + msg.error.message));
    else entry.resolve(msg.result);
  });
  socket.addEventListener("close", () => {
    for (const [number, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(number);
      entry.reject(new Error("Browser disconnected during " + entry.method));
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const number = ++id;
      const timer = setTimeout(() => {
        pending.delete(number);
        reject(new Error(method + " timeout"));
      }, 20000);
      pending.set(number, { resolve, reject, timer, method });
      socket.send(JSON.stringify({ id: number, method, params, sessionId }));
    });
  const attach = async (id) => (await send("Target.attachToTarget", { targetId: id, flatten: true })).sessionId;
  async function exec(session, fn, ...args) {
    const result = await send(
      "Runtime.evaluate",
      {
        expression: "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")",
        returnByValue: true,
        awaitPromise: true,
      },
      session,
    );
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  return { send, exec, attach, close: () => socket.close() };
}

try {
  await cp(original, extension, { recursive: true });
  // Isolate the test identity from any native host registered on the machine. All JS is original.
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const testKey = publicKey.export({ format: "der", type: "spki" });
  const id = checksum(testKey)
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (n) => String.fromCharCode(97 + parseInt(n, 16)));
  manifest.key = testKey.toString("base64");
  for (const name of ["permissions", "optional_permissions"])
    manifest[name] = (manifest[name] ?? []).filter((v) => v !== "nativeMessaging");
  await writeFile(path.join(extension, "manifest.json"), JSON.stringify(manifest));
  await writeFile(path.join(extension, "qa-blank.html"), "<!doctype html><title>Isolated sender verification</title>");
  assert.equal(checksum(await readFile(path.join(extension, workerPath))), checksum(originalCode));

  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  processHandle = spawn(
    browser,
    [
      "--headless=new",
      "--no-first-run",
      "--disable-sync",
      "--disable-gpu",
      "--disable-component-update",
      "--disable-background-networking",
      "--disable-quic",
      "--proxy-bypass-list=<-loopback>",
      "--proxy-server=http://127.0.0.1:" + proxy.address().port,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  exited = once(processHandle, "exit");
  const endpoint = await until(async () => {
    if (processHandle.exitCode !== null) throw new Error("Temporary browser exited");
    try {
      const [port, uri] = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).trim().split(/\r?\n/);
      if (port && uri) return "ws://127.0.0.1:" + Number(port) + uri;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }, "private browser");
  cdp = await connect(endpoint);
  const prefix = "chrome-extension://" + id + "/";
  const find = async (predicate, name) =>
    until(async () => (await cdp.send("Target.getTargets")).targetInfos.find(predicate), name);
  const sw = await find(
    (target) => target.type === "service_worker" && target.url === prefix + workerPath,
    "packaged extension worker",
  );
  const worker = await cdp.attach(sw.targetId);
  const offUrl = prefix + "src/entries/offscreen/offscreen.html";
  const off = await find((t) => t.url === offUrl, "production offscreen document");
  const offscreen = await cdp.attach(off.targetId);
  await until(() => cdp.exec(offscreen, () => document.readyState === "complete"), "offscreen module load");
  const runtimeCapabilities = await cdp.exec(offscreen, () => ({
    getManifest: typeof chrome.runtime.getManifest,
    getURL: typeof chrome.runtime.getURL,
    sendMessage: typeof chrome.runtime.sendMessage,
    id: typeof chrome.runtime.id,
  }));
  await cdp.exec(
    worker,
    async (expected) => {
      if (chrome.runtime.id !== expected || (await chrome.permissions.contains({ permissions: ["nativeMessaging"] })))
        throw new Error("Profile not isolated");
      await chrome.storage.local.set({
        metadata: {
          sites: { piggo: { allowSearch: true, isOffline: false, inputSetting: { token: "test-piggo-key" } } },
        },
      });
    },
    id,
  );

  // Observe the actual sender supplied by Chromium. Stub only the two remote network
  // responses in the offscreen renderer, leaving the real listener/site/request/parser intact.
  await cdp.exec(
    offscreen,
    (bytes) => {
      globalThis.routingEvidence = { senders: [], fetches: [] };
      chrome.runtime.onMessage.addListener((msg, sender) => {
        if (msg.type === "web-torrent-file")
          routingEvidence.senders.push({
            own: sender.id === chrome.runtime.id,
            tab: !!sender.tab,
            url: sender.url?.replace(location.origin + "/", "") ?? null,
          });
      });
      const signed = "https://piggo.me/download.php?id=42&passkey=offline-test-only";
      globalThis.fetch = async (input, options = {}) => {
        const url = new URL(typeof input === "string" ? input : (input.url ?? input.href));
        const headers = new Headers(options.headers);
        if (
          url.href === "https://api.piggo.me/v1/api/torrents/42/download-link" &&
          options.method === "POST" &&
          headers.get("Authorization") === "Bearer test-piggo-key"
        ) {
          routingEvidence.fetches.push("fixture-sign");
          return Response.json({ code: 0, data: { url: signed }, msg: "OK", time: 0 });
        }
        if (url.href === signed && options.method === "GET" && !headers.has("Authorization")) {
          routingEvidence.fetches.push("fixture-metainfo");
          return new Response(bytes, { headers: { "Content-Type": "application/x-bittorrent" } });
        }
        routingEvidence.fetches.push("unexpected");
        throw new Error("Fixture blocked unexpected request");
      };
    },
    fixture,
  );
  const message = { type: "web-torrent-file", torrent: { site: "piggo", id: 42, title: "Offline routing fixture" } };
  let response;
  try {
    response = await cdp.exec(worker, (msg) => chrome.runtime.sendMessage(msg), message);
  } catch (error) {
    console.error(
      "Real offscreen API and observed senders",
      JSON.stringify({ runtimeCapabilities, evidence: await cdp.exec(offscreen, () => routingEvidence) }),
    );
    throw error;
  }
  const evidence = await cdp.exec(offscreen, () => routingEvidence);
  assert.equal(response?.size, Buffer.byteLength(fixture), "worker response mismatch: " + JSON.stringify(evidence));
  assert.equal(response.encoded, Buffer.from(fixture).toString("base64"));
  assert.deepEqual(evidence.fetches, ["fixture-sign", "fixture-metainfo"]);
  assert.equal(evidence.senders.length, 1);
  assert.ok(evidence.senders[0].own && !evidence.senders[0].tab);
  assert.equal(evidence.senders[0].url, workerPath);

  await cdp.exec(worker, () =>
    chrome.tabs.create({ url: chrome.runtime.getURL("qa-blank.html"), active: false }).then((t) => t.id),
  );
  const tab = await find((t) => t.type === "page" && t.url === prefix + "qa-blank.html", "local fixture tab");
  const tabSession = await cdp.attach(tab.targetId);
  const ignored = await cdp.exec(
    tabSession,
    async (msg) => {
      try {
        return (await chrome.runtime.sendMessage(msg)) ?? null;
      } catch {
        return null;
      }
    },
    message,
  );
  assert.equal(ignored, null);
  const scored = await cdp.exec(offscreen, () => routingEvidence);
  assert.deepEqual(scored.fetches, evidence.fetches);
  assert.equal(scored.senders.length, 2);
  assert.deepEqual(scored.senders[1], { own: true, tab: true, url: "qa-blank.html" });
  const version = (await cdp.send("Browser.getVersion")).product;
  const report = {
    browser: version,
    extensionVersion: manifest.version_name,
    serviceWorkerSha256: checksum(originalCode),
    offscreenTarget: off.type,
    returnedBytes: response.size,
    sha256: checksum(Buffer.from(response.encoded, "base64")),
    acceptedWorker: scored.senders[0],
    rejectedTab: scored.senders[1],
    runtimeCapabilities,
    interceptedRequests: scored.fetches,
    realNetworkRequestsForwarded: 0,
    nativeMessagingEnabled: false,
  };
  console.log(JSON.stringify(report));
} finally {
  if (cdp) {
    await Promise.race([cdp.send("Browser.close").catch(() => {}), sleep(800)]);
    cdp.close();
  }
  if (processHandle && processHandle.exitCode === null) {
    await Promise.race([exited, sleep(1700)]);
    if (processHandle.exitCode === null) processHandle.kill();
  }
  proxy.closeAllConnections();
  if (proxy.listening) await new Promise((r) => proxy.close(r));
  if (path.dirname(temporary) === scratchParent && path.basename(temporary).startsWith("bridge-msg-test-")) {
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}
