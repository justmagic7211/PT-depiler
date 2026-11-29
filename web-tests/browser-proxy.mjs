// PTD_TEST_BROWSER=/path/to/browser node web-tests/browser-proxy.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { proxyArgs } from "../deploy/proxy-args.mjs";

const browser = process.env.PTD_TEST_BROWSER;
assert.ok(browser, "Set PTD_TEST_BROWSER to a Chromium browser");
const target = "via-proxy.ptd.test";
const direct = "direct.ptd.test";
// All fixture servers reply locally. None connects to a requested destination.
const origin = createServer((req, res) => res.end("DIRECT_FIXTURE"));
const http = createServer((req, res) => res.end(new URL(req.url).hostname === target ? "HTTP_FIXTURE" : "unexpected"));
http.on("connect", (_req, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
const socks = createTcpServer(socket => {
  let stage = "greeting";
  let data = Buffer.alloc(0);
  socket.on("error", () => {});
  socket.on("data", chunk => {
    data = Buffer.concat([data, chunk]);
    if (data.length > 65536) return socket.destroy();
    if (stage === "greeting") {
      if (data.length < 2 || data.length < 2 + data[1]) return;
      if (data[0] !== 5) return socket.destroy();
      data = data.subarray(2 + data[1]);
      socket.write(Buffer.from([5, 0]));
      stage = "request";
    }
    if (stage === "request") {
      if (data.length < 5) return;
      if (data[1] !== 1 || data[3] !== 3) return socket.destroy();
      const length = data[4];
      if (data.length < 7 + length) return;
      if (data.toString("ascii", 5, 5 + length) !== target) return socket.destroy();
      data = data.subarray(7 + length);
      socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]));
      stage = "http";
    }
    if (stage === "http" && data.includes("\r\n\r\n")) {
      socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: 13\r\n\r\nSOCKS_FIXTURE");
    }
  });
});
const servers = [origin, http, socks];
const connections = new Set();
const directory = await mkdtemp(path.join(tmpdir(), "ptd-proxy-check-"));
try {
  for (const server of servers) {
    server.on("connection", socket => { connections.add(socket); socket.on("close", () => connections.delete(socket)); });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  for (const [scheme, server, host, expected] of [
    ["http", http, target, "HTTP_FIXTURE"], ["socks5", socks, target, "SOCKS_FIXTURE"], ["http", http, direct, "DIRECT_FIXTURE"],
  ]) {
    const args = proxyArgs(scheme + "://127.0.0.1:" + server.address().port, direct);
    const { stdout } = await promisify(execFile)(browser, [
      "--headless", "--disable-gpu", "--disable-background-networking", "--disable-extensions", "--no-first-run",
      "--user-data-dir=" + path.join(directory, expected), "--host-resolver-rules=MAP " + direct + " 127.0.0.1",
      ...args, "--dump-dom", "http://" + host + ":" + origin.address().port + "/fixture",
    ], { timeout: 30000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    assert.ok(stdout.includes(expected), "Browser route did not reach " + expected);
  }
  console.log("Verified actual browser requests through HTTP, SOCKS5 and the explicit direct host.");
} finally {
  for (const socket of connections) socket.destroy();
  await Promise.all(servers.filter(s => s.listening).map(s => new Promise(done => s.close(done))));
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
