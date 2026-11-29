// PTD_TEST_BROWSER=/path/to/chromium node web-tests/browser-smoke.mjs
// Build dist-web first. Uses an empty, temporary profile and a fixture extension bridge.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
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
const handle = randomUUID();
const transfer = randomUUID();
const metainfo = Buffer.from("d4:infod6:lengthi1e4:name1:x12:piece lengthi16384e6:pieces20:abcdefghijklmnopqrstee");
let client, submissions = 0;
const recorder = createServer(async (req,res) => {
  if(req.method !== "POST" || req.url !== "/transmission/rpc") { res.writeHead(404).end(); return; }
  const chunks=[];
  for await (const part of req) chunks.push(part);
  const body=JSON.parse(Buffer.concat(chunks));
  if(body.method !== "torrent-add" || body.arguments?.metainfo !== metainfo.toString("base64")) {res.writeHead(400).end(); return;}
  submissions++;
  res.setHeader("Content-Type","application/json");
  res.end(JSON.stringify({result:"success",arguments:{"torrent-added":{id:1}}}));
});
const tokenField = { name: "token", label: "Token", hint: "在控制台-实验室获取存取令牌并填入此处", required: true };
const optionalField = { name: "passkey", label: "Passkey", hint: "", required: false };
let queries = [];
let historyEnabled = true;
let downloads = Array.from({ length: 4 }, (_, i) => ({
  id: "n:" + (i + 1), title: "历史种子 " + (i + 1), siteId: "alpha", downloaderId: "fixture-client",
  downloaderName: "临时 Transmission", status: "sent", time: 1700000000000 - i * 1000,
}));
let ready = false;
async function connect() {
  if (!ready) {
    ready = true;
    throw new Error("fixture disconnected");
  }
  return async (method, params) => {
    calls.push({ method, params });
    if (method === "webSearchHistoryRecord") {
      const id = queries.find(entry => entry.keyword === params.keyword)?.id ?? randomUUID();
      queries = [{ id, updatedAt: Date.now(), ...params }, ...queries.filter(entry => entry.id !== id)];
      return { ok: true };
    }
    if (method === "webSearchHistoryList") return queries;
    if (method === "webSearchHistoryRemove") {
      queries = params.clear ? [] : queries.filter(entry => !params.ids.includes(entry.id));
      return { ok: true };
    }
    if (method === "webDownloadHistory") {
      if (params.action === "list") return { items: downloads, enabled: historyEnabled, next: null };
      if (params.action === "setting") return { enabled: historyEnabled = params.enabled };
      if (params.action === "remove") {
        const before = downloads.length;
        downloads = params.all ? [] : downloads.filter(entry => !params.ids.includes(entry.id));
        return { count: before - downloads.length };
      }
    }
    if (method === "webSites") return rows;
    if (method === "webManagedSites") return rows.map((row) => ({ ...row, available: true }));
    if (method === "webRemoveSite") {
      const index = rows.findIndex((row) => row.id === params.siteId);
      if (index !== -1) rows.splice(index, 1);
      return { removed: index !== -1 };
    }
    if (method === "webUserData") return rows.map(row => ({ siteId:row.id,
      status:row.id === "alpha" ? "ok" : "offline", uploaded:1024, downloaded:512, ratio:2, seeding:7, updatedAt:1700000000000 }));
    if (method === "webRefreshUserData") return {siteId:params.siteId,status:"ok",uploaded:2048,downloaded:512,ratio:4,seeding:8,updatedAt:1700000010000};
    if (method === "webRestoreSites") return {added:0,updated:0,unchanged:params.sites.length,needsCredentials:[]};
    if (method === "webListDownloaders") return [client];
    if (method === "webPrepareTorrent") {
      assert.deepEqual(params, {siteId:"alpha",handle,downloaderId:client.id});
      return {transfer,size:metainfo.length,client};
    }
    if (method === "webTorrentChunk") {
      assert.deepEqual(params,{transfer,index:0});
      return {data:metainfo.toString("base64")};
    }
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
    if (method === "webSearchTorrents") {
      if (params.keyword === "empty") return { status: 8, data: [] };
      if (params.siteId === "beta") return { status: 7, data: [] };
      return { status: 3, data: [{ id: 101, title: "Fixture title", size: 2048, seeders: 2, leechers: 0, downloadHandle:handle }] };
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
    await click("发送到下载器");
    await text("临时 Transmission");
    await click("发送种子");
    await text("种子已发送到下载器");
    await click("关闭");
    await field("input[autocomplete=off]", "empty");
    await click("搜索");
    await text("本次搜索没有返回条目");
    if (document.body.innerText.includes("Fixture title")) throw new Error("stale result");
    await click("站点管理");
    await click("添加站点");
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
    await field(".site-list-filters input[type=search]", "M-Team");
    await until(() => document.querySelectorAll(".managed-site-list > li").length === 1, "filtered sites");
    await click("暂停搜索");
    await text("M-Team 已暂停搜索");
    await click("启用搜索");
    await text("M-Team 已启用搜索");
    await click("编辑 M-Team");
    const offlineLabel = await until(
      () => [...document.querySelectorAll(".site-toggles label")].find((label) => label.textContent.trim() === "标记为离线"),
      "offline switch",
    );
    offlineLabel.click();
    await click("保存设置");
    await until(() => document.querySelector(".managed-site-list .site-state")?.textContent.trim() === "离线", "offline state saved");
    const state = document.querySelector(".site-list-filters select");
    state.value = "可搜索";
    state.dispatchEvent(new Event("change", { bubbles: true }));
    await text("没有符合条件的站点");
    state.value = "离线";
    state.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => document.querySelector(".managed-site-list .directory-name")?.textContent === "M-Team", "offline filter");
    state.value = "";
    state.dispatchEvent(new Event("change", { bubbles: true }));
    offlineLabel.click();
    await click("保存设置");
    await until(() => document.querySelector(".managed-site-list .site-state")?.textContent.trim() === "可搜索", "online state saved");
    await click("移除");
    await text("移除 M-Team？");
    await click("取消");
    await until(() => !document.querySelector("dialog[open]"), "remove cancelled");
    if (!document.querySelector(".managed-site-list > li")) throw new Error("cancel removed site");
    await click("移除");
    await click("确认移除");
    await text("已移除 M-Team");
    await until(() => !document.querySelector(".managed-site-list > li"), "confirmed removal");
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
    await click("我的数据");
    await text("做种数");
    await text("有数据");
    await click("刷新 Alpha");
    await text("Alpha · 有数据");
    await click("刷新全部");
    await text("刷新完成");
    await click("备份恢复");
    const upload = await until(() => document.querySelector('input[type=file]'), "backup file selector");
    const dt = new DataTransfer();
    const documentData={format:"pt-depiler-web-sites",version:1,sites:[{id:"alpha",allowSearch:true,offline:false}]};
    dt.items.add(new File([JSON.stringify(documentData)], "sites.json", {type:"application/json"}));
    upload.files=dt.files;
    upload.dispatchEvent(new Event("change", {bubbles:true}));
    await text("恢复预览");
    await click("确认合并恢复");
    await text("恢复完成");
    const ariaClick = async (label) => (await until(() => [...document.querySelectorAll("[aria-label]")].find(
      el => el.getAttribute("aria-label") === label && !el.disabled), label)).click();
    await click("搜索历史");
    await ariaClick("重新搜索 mixed");
    await text("Fixture title");
    await click("搜索历史");
    await ariaClick("删除 empty");
    await click("取消");
    await ariaClick("删除 empty");
    await click("确认删除");
    await text("已删除选中的记录");
    await click("清空历史");
    await click("确认清空");
    await text("暂无搜索记录");
    await click("下载历史");
    await text("历史种子 1");
    await ariaClick("选择 历史种子 1");
    await ariaClick("选择 历史种子 2");
    await click("删除所选");
    await click("确认删除");
    await text("已删除选中的记录");
    await click("清空历史");
    await click("确认清空");
    await text("暂无下载记录");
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
  recorder.listen(0,"127.0.0.1");
  await once(recorder,"listening");
  client={id:"fixture-client",name:"临时 Transmission",type:"Transmission",address:"http://127.0.0.1:"+recorder.address().port,enabled:true};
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
  assert.equal(submissions,1);
  const saves = calls.filter((call) => call.method === "webSaveSite");
  assert.deepEqual(saves.map((call) => call.params.existing), [false, true, true, true, true, true]);
  assert.deepEqual(saves.map((call) => call.params.offline), [false, false, false, false, true, false]);
  assert.deepEqual(calls.filter((call) => call.method === "webRemoveSite"), [{ method: "webRemoveSite", params: { siteId: "mteam" } }]);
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
    "Browser smoke passed: site management, search replay, both histories, confirmed deletion, torrent delivery, account statistics, backup restore and logout.",
  );
} finally {
  recorder.closeAllConnections();
  if(recorder.listening) await new Promise(resolve=>recorder.close(resolve));
  service.closeAllConnections();
  if (service.listening) await new Promise((resolve) => service.close(resolve));
  if (path.dirname(scratch) === path.resolve(tmpdir()) && path.basename(scratch).startsWith("ptd-browser-smoke-")) {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
