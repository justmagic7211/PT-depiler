// From the repository root: node web-tests/parser-run.mjs
// Set PTD_TEST_BROWSER to a Chrome/Chromium/Edge executable if it is outside the usual locations.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { build } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixture = path.join(root, "web-tests/parser-fixtures.js");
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
const output = await build({
  root,
  configFile: false,
  logLevel: "error",
  resolve: {
    alias: [
      { find: /^(node:)?path$/, replacement: path.join(root, "src/extends/shims/path.ts") },
      { find: "@/messages.ts", replacement: "virtual:fixture-messaging" },
      { find: "@ptd", replacement: path.join(root, "src/packages") },
      { find: "~", replacement: path.join(root, "src") },
      { find: "@", replacement: path.join(root, "src/entries") },
    ],
  },
  plugins: [
    {
      name: "fixture-messaging",
      resolveId(id) {
        if (id === "virtual:fixture-messaging") return "\0" + id;
      },
      load(id) {
        if (id === "\0virtual:fixture-messaging")
          return `export async function sendMessage(method, data) {
            if (!["updateDNRSessionRules", "removeDNRSessionRuleById"].includes(method)) throw new Error("Unexpected extension RPC in parser test");
            globalThis.observeFixtureMessage?.(method, data);
          }`;
      },
    },
  ],
  define: { __BROWSER__: JSON.stringify("chrome"), __EXT_VERSION__: JSON.stringify("test") },
  build: { write: false, target: "es2023", lib: { entry: fixture, formats: ["iife"], name: "PtdFixture" } },
});
const code = (Array.isArray(output) ? output[0] : output).output.find((x) => x.type === "chunk").code;
const directory = await mkdtemp(path.join(tmpdir(), "ptd-parser-"));
try {
  const page = path.join(directory, "test.html");
  await writeFile(
    page,
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'"><pre id="result">pending</pre><script src="fixture.js"></script>',
  );
  await writeFile(path.join(directory, "fixture.js"), code);
  const proc = spawnSync(
    browser,
    [
      "--headless",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-networking",
      "--no-first-run",
      "--user-data-dir=" + path.join(directory, "profile"),
      "--dump-dom",
      "--virtual-time-budget=3000",
      pathToFileURL(page).href,
    ],
    { encoding: "utf8", timeout: 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  if (proc.error) throw proc.error;
  assert.equal(proc.status, 0, proc.stderr.slice(-1000));
  assert.match(proc.stdout, /<pre id="result" data-status="passed">NexusPHP, Unit3D, Gazelle, M-Team, Piggo, HDArea<\/pre>/);
  console.log("Verified HTML search parsing and M-Team, Piggo, HDArea API credentials in Chromium.");
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
