// Real asynchronous IndexedDB upgrades and transactions need a completion signal.
// Chromium's --dump-dom can exit while a disk-backed transaction is still in flight.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const browser =
  process.env.PTD_TEST_BROWSER ||
  [
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
if (!browser) throw new Error("Set PTD_TEST_BROWSER to an installed Chromium browser");
const built = await build({
  root,
  configFile: false,
  logLevel: "error",
  resolve: { alias: { "@": path.join(root, "src/entries") } },
  build: {
    write: false,
    target: "es2023",
    lib: {
      entry: path.join(root, "web-tests/download-history-fixture.js"),
      formats: ["iife"],
      name: "PtdHistoryFixture",
    },
  },
});
const js = (Array.isArray(built) ? built[0] : built).output.find((file) => file.type === "chunk").code;
const done = Promise.withResolvers();
const nonce = crypto.randomUUID();
const server = createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/" + nonce) {
    const parts = [];
    for await (const part of req) parts.push(part);
    done.resolve(Buffer.concat(parts).toString("utf8").slice(0, 500));
    res.end();
    return;
  }
  if (req.url === "/fixture.js") {
    res.writeHead(200, { "Content-Type": "application/javascript" });
    res.end(
      js +
        "\nPtdHistoryFixture.verifyDownloadHistoryDb().then(() => 'ok', e => String(e))" +
        ".then(body => fetch('/" +
        nonce +
        "', { method: 'POST', body }));",
    );
    return;
  }
  if (req.url !== "/") {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": "text/html",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self'",
  });
  res.end('<!doctype html><meta charset="utf-8"><script src="/fixture.js"></script>');
});
const directory = await mkdtemp(path.join(tmpdir(), "ptd-history-"));
let child, timer;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  child = spawn(
    browser,
    [
      "--headless",
      "--disable-gpu",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-extensions",
      "--user-data-dir=" + directory,
      "http://127.0.0.1:" + server.address().port + "/",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  const result = await Promise.race([
    done.promise,
    once(child, "exit").then(() => "Browser exited"),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve("IndexedDB fixture timed out"), 30000);
    }),
  ]);
  assert.equal(result, "ok");
  console.log(
    "Verified legacy profile migration, mixed pagination, redaction, receipt durability and history removal in Chromium.",
  );
} finally {
  clearTimeout(timer);
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
  }
  server.closeAllConnections();
  server.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
