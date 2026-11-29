import assert from "node:assert/strict";
import test from "node:test";
import { checkEdgeProcesses, procArgs } from "../deploy/edge/processes.mjs";

const profile = "/config/.config/microsoft-edge";
const page = "chrome-extension://fixture/options.html";
const flags = [`--user-data-dir=${profile}`, "--load-extension=/opt/ptd/extension", page];
function process(pid, ppid, name, cmdline, filters = 1) {
  return { pid, ppid, name, args: procArgs(cmdline), status: `Uid:\t1000\t1000\nSeccomp:\t2\nSeccomp_filters:\t${filters}\n` };
}
const browser = process(20, 10, "msedge", ["msedge", ...flags, ""].join("\0"));
const zygote = process(22, 20, "msedge", "msedge --type=zygote\0\0");
const renderer = process(24, 22, "msedge", "msedge --type=renderer --renderer-client-id=7\0", 2);
const opaqueChild = process(25, 22, "msedge", browser.args.join(" "));

test("counts one profile owner despite inherited browser argv and rewritten subprocess titles", () => {
  checkEdgeProcesses([browser, zygote, opaqueChild, renderer], 20, profile, page);
  const namedRenderer = process(27, 22, "CrRendererMain", "msedge", 2);
  checkEdgeProcesses([browser, zygote, namedRenderer], 20, profile, page);
});
test("detects a second top-level browser, wrong profile owner, and inherited Docker-only seccomp", () => {
  const secondBrowser = process(50, 1, "msedge", "msedge");
  assert.throws(() => checkEdgeProcesses([browser, zygote, renderer, secondBrowser], 20, profile, page), /one managed/);
  assert.throws(() => checkEdgeProcesses([browser, zygote, renderer], 22, profile, page), /one managed/);
  const unprotected = process(24, 22, "msedge", "msedge --type=renderer", 1);
  assert.throws(() => checkEdgeProcesses([browser, zygote, unprotected], 20, profile, page), /sandboxed renderer/);
  const unrelated = process(26, 1, "CrRendererMain", "msedge --type=renderer", 3);
  assert.throws(() => checkEdgeProcesses([browser, unrelated], 20, profile, page), /sandboxed renderer/);
});
