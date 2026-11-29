import assert from "node:assert/strict";

// Chromium can replace argv with a single space-separated process title. The
// flags and packaged paths we check here contain neither spaces nor NULs.
export function procArgs(cmdline) {
  return cmdline.split(/[\s\0]+/).filter(Boolean);
}

export function checkEdgeProcesses(processes, ownerPid, profile, optionsUrl) {
  const byPid = new Map(processes.map(p => [p.pid, p]));
  function hasAncestor(p, predicate) {
    const visited = new Set([p.pid]);
    for (let parent = byPid.get(p.ppid); parent && !visited.has(parent.pid); parent = byPid.get(parent.ppid)) {
      if (predicate(parent)) return true;
      visited.add(parent.pid);
    }
    return false;
  }
  const edge = p => p.name === "msedge";
  const managed = p => p.args.includes(`--user-data-dir=${profile}`) && p.args.includes("--load-extension=/opt/ptd/extension");
  const role = p => p.args.find(arg => arg.startsWith("--type="))?.slice(7);
  const filterCount = p => Number(/^Seccomp_filters:\s+(\d+)$/m.exec(p.status)?.[1]);
  const browser = byPid.get(ownerPid);
  // SingletonLock is maintained by Edge and names the process owning this
  // profile. Zygote children can inherit flags from it, so also check ancestry.
  const roots = processes.filter(p => edge(p) && !role(p) && !hasAncestor(p, edge));
  const summary = processes.filter(p => edge(p) || p.name === "CrRendererMain").map(p => ({
    pid: p.pid, ppid: p.ppid, managed: managed(p), renderer: role(p) === "renderer" || p.name === "CrRendererMain",
    typed: Boolean(role(p)), seccompFilters: filterCount(p),
  }));
  assert.ok(browser && roots.length === 1 && roots[0] === browser && managed(browser),
    `Expected one managed top-level browser owning the profile (PID ${ownerPid}). Processes: ${JSON.stringify(summary)}`);
  assert.match(browser.status, /^Uid:\s+[1-9]\d*\s/m, "Edge must run as a non-root user");
  assert.ok(browser.args.includes(optionsUrl), "The desktop must start on the built extension's options page");
  assert.ok(!browser.args.includes("--no-sandbox"), "Edge's process sandbox must remain enabled");
  const renderers = processes.filter(p => (role(p) === "renderer" || p.name === "CrRendererMain") &&
    hasAncestor(p, ancestor => ancestor === browser));
  const browserFilters = filterCount(browser);
  const sandboxed = renderers.some(p => /^Seccomp:\s+2$/m.test(p.status) &&
    (!Number.isFinite(browserFilters) || !Number.isFinite(filterCount(p)) || filterCount(p) > browserFilters));
  assert.ok(sandboxed, `Expected a sandboxed renderer descended from the managed browser. Processes: ${JSON.stringify(summary)}`);
}
