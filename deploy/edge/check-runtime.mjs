// Run inside the Edge container after deploy/smoke.mjs connects the real bridge.
import assert from "node:assert/strict";
import { readdir, readFile, readlink } from "node:fs/promises";
import { get } from "node:https";
import { checkEdgeProcesses, procArgs } from "./processes.mjs";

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
const lock = await readlink(`${profile}/SingletonLock`);
const ownerPid = Number(/-(\d+)$/.exec(lock)?.[1]);
assert.ok(Number.isSafeInteger(ownerPid) && ownerPid > 0, "Edge must own the persistent profile lock");

const processes = [];
for (const pid of await readdir("/proc")) {
  if (!/^\d+$/.test(pid)) continue;
  try {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    if (/^State:\s+Z\b/m.test(status)) continue;
    const name = /^Name:\s+(.+)$/m.exec(status)?.[1];
    const ppid = Number(/^PPid:\s+(\d+)$/m.exec(status)?.[1]);
    const args = name === "msedge" || name === "CrRendererMain" ? procArgs(await readFile(`/proc/${pid}/cmdline`, "utf8")) : [];
    processes.push({ pid: Number(pid), ppid, name, args, status });
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
  }
}
checkEdgeProcesses(processes, ownerPid, profile, optionsUrl);
console.log("Edge desktop authentication, shared profile, extension startup and renderer sandbox passed.");
