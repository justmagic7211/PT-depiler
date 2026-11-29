// Run inside the Edge container after deploy/smoke.mjs connects the real bridge.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { get } from "node:https";

function desktopStatus(auth) {
  return new Promise((resolve, reject) => {
    // LinuxServer generates a local certificate for its loopback HTTPS desktop.
    const request = get("https://127.0.0.1:3001/", { auth, rejectUnauthorized: false, timeout: 5000 }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("timeout", () => request.destroy(new Error("Desktop did not respond")));
    request.on("error", reject);
  });
}

assert.equal(await desktopStatus(), 401, "Anonymous desktop access must be rejected");
assert.equal(await desktopStatus(`${process.env.CUSTOM_USER || "admin"}:${process.env.PASSWORD}`), 200,
  "Configured desktop credentials must open the HTTPS desktop");

const profile = "/config/.config/microsoft-edge";
const digest = await readFile("/opt/ptd/extension.sha256", "utf8");
assert.equal(await readFile(`${profile}/.ptd-extension.sha256`, "utf8"), digest);
const manifest = JSON.parse(await readFile("/etc/opt/edge/native-messaging-hosts/com.ptd.native.json", "utf8"));
const extension = JSON.parse(await readFile("/opt/ptd/extension/manifest.json", "utf8"));
const optionsUrl = new URL(extension.options_ui.page, manifest.allowed_origins[0]).href;

const processes = [];
for (const pid of await readdir("/proc")) {
  if (!/^\d+$/.test(pid)) continue;
  try {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    if (!/^Name:\s+msedge$/m.test(status)) continue;
    const args = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").filter(Boolean);
    if (args.length) processes.push({ args, status });
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
  }
}
const browsers = processes.filter(p => !p.args.some(arg => arg.startsWith("--type=")));
assert.equal(browsers.length, 1, "The GUI and native bridge must share exactly one browser process");
const [browser] = browsers;
assert.match(browser.status, /^Uid:\s+[1-9]\d*\s/m, "Edge must run as a non-root user");
assert.ok(browser.args.includes(`--user-data-dir=${profile}`), "Edge must use the persistent volume");
assert.ok(browser.args.includes(optionsUrl), "The desktop must start on the built extension's options page");
assert.ok(browser.args.includes("--load-extension=/opt/ptd/extension"), "The packaged extension must be loaded");
assert.ok(!browser.args.includes("--no-sandbox"), "Edge's process sandbox must remain enabled");
const renderer = processes.find(p => p.args.includes("--type=renderer") && /^Seccomp:\s+2$/m.test(p.status));
assert.ok(renderer, "Expected a renderer with active seccomp filtering");
const filterCount = status => Number(/^Seccomp_filters:\s+(\d+)$/m.exec(status)?.[1]);
if (Number.isFinite(filterCount(browser.status)) && Number.isFinite(filterCount(renderer.status))) {
  assert.ok(filterCount(renderer.status) > filterCount(browser.status),
    "The renderer should have a browser sandbox filter in addition to Docker's filters");
}
console.log("Edge desktop authentication, shared profile, extension startup and renderer sandbox passed.");
