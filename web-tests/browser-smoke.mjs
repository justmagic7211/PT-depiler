// PTD_TEST_BROWSER=/path/to/chromium node web-tests/browser-smoke.mjs
// Build dist-web first. Uses an empty, temporary profile and a fixture extension bridge.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createWebServer } from "../web-server/main.mjs";

const executable = process.env.PTD_TEST_BROWSER;
if (!executable) throw new Error("Set PTD_TEST_BROWSER to a Chromium-compatible browser executable.");
const rows = [
  { id: "alpha", name: "Alpha", allowSearch: true, offline: false },
  { id: "beta", name: "Beta", allowSearch: true, offline: false },
];
const calls = [];
const tokenField = { name: "token", label: "Token", hint: "在控制台-实验室获取存取令牌并填入此处", required: true };
const optionalField = { name: "passkey", label: "Passkey", hint: "", required: false };
let ready = false;
async function connect() {
  if (!ready) {
    ready = true;
    throw new Error("fixture disconnected");
  }
  return async (method, params) => {
    calls.push({ method, params });
    if (method === "webSites") return rows;
    if (method === "webCatalog")
      return [...rows.slice(0, 2), { id: "mteam", name: "M-Team" }].map((site) => ({
        ...site,
        hosts: ["example.invalid"],
        inputFields: site.id === "mteam" ? [tokenField, optionalField] : site.id === "alpha" ? [optionalField] : [],
      }));
    if (method === "webSaveSite") {
      const index = rows.findIndex((row) => row.id === params.siteId);
      const site = {
        id: params.siteId,
        name: "M-Team",
        allowSearch: params.allowSearch,
        offline: params.offline,
        configuredFields: [
          ...new Set([...(rows[index]?.configuredFields ?? []), ...Object.keys(params.inputSetting ?? {})]),
        ],
      };
      rows.splice(index === -1 ? rows.length : index, index === -1 ? 0 : 1, site);
      return { ok: true };
    }
    if (method === "webImportCookies") return { count: 1 };
    if (method === "webCloudConfig") return { ok: true };
    if (method === "webCloudSync") return { count: 2 };
    if (method === "getSiteSearchResult") {
      if (params.keyword === "empty") return { status: 8, data: [] };
      if (params.siteId === "beta") return { status: 7, data: [] };
      return { status: 3, data: [{ id: 101, title: "Fixture title", size: 2048, seeders: 2, leechers: 0 }] };
    }
    throw new Error("Unexpected fixture call");
  };
}

// These actions execute alongside the production Vue bundle on the temporary test page.
// They interact only with rendered fields, buttons, and page text.
async function exercisePage() {
  async function until(check, description) {
    for (let i = 0; i < 600; i++) {
      const result = check();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(description);
  }
  const text = (value) => until(() => document.body.innerText.includes(value), value);
  const field = async (selector, value) => {
    const input = await until(() => document.querySelector(selector), selector);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const click = async (label) => {
    const button = await until(
      () =>
        [...document.querySelectorAll("button")].find(
          (button) => !button.disabled && (button.textContent.trim() === label || button.title === label),
        ),
      label,
    );
    button.click();
  };
  try {
    await text("管理员登录");
    await field("input[type=password]", "incorrect");
    await click("登录");
    await text("密码不正确");
    await field("input[type=password]", "fixture-password");
    await click("登录");
    await text("无法连接浏览器扩展");
    await click("刷新");
    await text("扩展已连接");
    await field("input[autocomplete=off]", "mixed");
    await click("搜索");
    await text("Fixture title");
    await text("需要登录");
    await field("input[autocomplete=off]", "empty");
    await click("搜索");
    await text("本次搜索没有返回条目");
    if (document.body.innerText.includes("Fixture title")) throw new Error("stale result");
    await click("站点管理");
    const picker = await until(() => document.querySelector(".v-autocomplete input"), "site selector");
    picker.focus();
    await field(".v-autocomplete input", "M-Team");
    const option = await until(
      () => [...document.querySelectorAll('[role="option"]')].find((row) => row.textContent.includes("M-Team")),
      "M-Team option",
    );
    option.click();
    await click("添加站点");
    await text("请填写必填项：Token");
    await text("在控制台-实验室获取存取令牌并填入此处");
    await field("input[type=password][name=token]", "fixture-site-token");
    await field("input[type=password][name=passkey]", "fixture-site-passkey");
    await click("添加站点");
    await text("站点设置已保存");
    await until(
      () =>
        [...document.querySelectorAll(".configured-list button")].some((button) =>
          button.textContent.includes("M-Team"),
        ),
      "added site",
    );
    await until(() => document.querySelector("input[name=token]")?.placeholder === "已设置", "redacted token status");
    if (document.querySelector("input[name=token]").value || document.body.innerText.includes("fixture-site-token")) {
      throw new Error("Saved token is visible");
    }
    await click("保存设置");
    await text("站点设置已保存");
    await field("input[name=passkey]", "discard-on-switch");
    const alpha = await until(
      () =>
        [...document.querySelectorAll(".configured-list button")].find((button) =>
          button.textContent.includes("Alpha"),
        ),
      "configured site",
    );
    alpha.click();
    await until(() => !document.querySelector("input[name=token]"), "switched sites");
    if (document.querySelector("input[name=passkey]").value) throw new Error("Draft moved across sites");
    await field(".subform input[type=password]", "sid=fixture-cookie-only");
    await click("导入至本站点");
    await text("已导入 1 个 Cookie");
    if (
      document.querySelector(".subform input[type=password]").value ||
      document.body.innerText.includes("fixture-cookie-only")
    ) {
      throw new Error("Cookie field was not cleared");
    }
    await click("CookieCloud");
    await field("input[type=url]", "https://cookies.example.invalid/");
    await field('input[spellcheck="false"]', "fixture-uuid");
    await field("input[type=password]", "fixture-cloud-only");
    await click("保存连接");
    await text("连接设置已保存");
    if (
      document.querySelector("input[type=password]").value ||
      document.body.innerText.includes("fixture-cloud-only")
    ) {
      throw new Error("CookieCloud password field was not cleared");
    }
    await click("立即同步");
    await text("同步完成，已导入 2 个 Cookie");
    await click("退出登录");
    await text("管理员登录");
    document.documentElement.dataset.smoke = "passed";
  } catch (error) {
    document.documentElement.dataset.smoke = "failed: " + error.message;
  }
}

const scratch = await mkdtemp(path.join(tmpdir(), "ptd-browser-smoke-"));
const directory = path.join(scratch, "site");
const service = createWebServer({ password: "fixture-password", directory, connect });
try {
  await cp(fileURLToPath(new URL("../dist-web/", import.meta.url)), directory, { recursive: true });
  const html = path.join(directory, "index.html");
  const entry = await readFile(html, "utf8");
  await writeFile(html, entry.replace("</body>", '<script type="module" src="/browser-actions.js"></script></body>'));
  await writeFile(path.join(directory, "browser-actions.js"), "(" + exercisePage.toString() + ")();");
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const { stdout } = await promisify(execFile)(
    executable,
    [
      "--headless",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-networking",
      "--no-first-run",
      "--user-data-dir=" + path.join(scratch, "profile"),
      "--virtual-time-budget=90000",
      "--dump-dom",
      "http://127.0.0.1:" + service.address().port,
    ],
    { timeout: 90000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  );
  assert.equal(stdout.match(/<html[^>]* data-smoke="([^"]+)"/)?.[1], "passed");
  const saves = calls.filter((call) => call.method === "webSaveSite");
  assert.equal(saves.length, 2);
  assert.deepEqual({ ...saves[0].params.inputSetting }, { token: "fixture-site-token", passkey: "fixture-site-passkey" });
  assert.deepEqual(saves[1].params.inputSetting ?? {}, {});
  assert.deepEqual(
    calls.filter((call) => call.method === "webImportCookies"),
    [{ method: "webImportCookies", params: { siteId: "alpha", cookies: "sid=fixture-cookie-only" } }],
  );
  assert.deepEqual(
    calls.filter((call) => call.method === "webCloudConfig"),
    [
      {
        method: "webCloudConfig",
        params: { address: "https://cookies.example.invalid/", uuid: "fixture-uuid", password: "fixture-cloud-only" },
      },
    ],
  );
  console.log(
    "Browser smoke passed: login, reconnect, partial and empty searches, site setup, Cookie import, CookieCloud sync, logout.",
  );
} finally {
  service.closeAllConnections();
  if (service.listening) await new Promise((resolve) => service.close(resolve));
  if (path.dirname(scratch) === path.resolve(tmpdir()) && path.basename(scratch).startsWith("ptd-browser-smoke-")) {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
