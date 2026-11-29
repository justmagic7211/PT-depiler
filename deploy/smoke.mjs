// Dedicated empty test profile only. Set PTD_SMOKE_MODE=restore for the second run.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
const base = "http://127.0.0.1:8080";
let session, csrf;
async function api(route, body) {
  const headers = session ? {cookie: session} : {};
  if (body) Object.assign(headers, {"content-type": "application/json", origin:base, "x-csrf-token":csrf ?? ""});
  const response = await fetch(base + route, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined, signal:AbortSignal.timeout(15000)});
  assert.equal(response.status, 200, route);
  if (route === "/api/login") session = response.headers.get("set-cookie").split(";")[0];
  return response.json();
}
const login = await api("/api/login", {password: process.env.PTD_ADMIN_PASSWORD});
csrf = login.csrf;
assert.ok(session && csrf);
let status;
for (let i=0;i<40;i++) {
  status = await api("/api/status");
  if (status.connected) break;
  await sleep(1500);
}
assert.equal(status.connected, true, status.message);
const catalog = await api("/api/catalog");
const site = catalog.find(row => row.hosts?.length);
assert.ok(site, "Live extension must supply a site from its compiled index");
const keyedSite = catalog.find(row => row.id === "mteam");
assert.ok(keyedSite?.inputFields.some(field => field.name === "token" && field.required), "M-Team Token field is missing");
const fixtureToken = "local-smoke-fixture-only";
const fixturePassword = "local-client-fixture-only";
const historyBefore = await api("/api/history/download");
assert.deepEqual(historyBefore.items, []);
assert.equal(historyBefore.enabled, process.env.PTD_SMOKE_MODE !== "restore");
assert.deepEqual(await api("/api/history/search"), {items:[]});
if (process.env.PTD_SMOKE_MODE !== "restore") {
  assert.deepEqual(await api("/api/sites"), [], "Test requires a fresh profile");
  await api("/api/sites", {siteId:site.id,allowSearch:false,offline:true});
  assert.deepEqual(await api("/api/cookies", {siteId:site.id,cookies:"ptd_ci_fixture=example"}), {count:1});
  await api("/api/sites", {siteId:keyedSite.id,allowSearch:false,offline:true,inputSetting:{token:fixtureToken}});
  const scratchSite = catalog.find(row => row.id !== site.id && row.id !== keyedSite.id);
  await api("/api/sites", {siteId:scratchSite.id,allowSearch:false,offline:true,existing:false});
  assert.ok((await api("/api/sites/manage")).some(row=>row.id === scratchSite.id));
  assert.deepEqual(await api("/api/sites/remove", {siteId:scratchSite.id}), {removed:true});
  assert.deepEqual(await api("/api/sites/remove", {siteId:scratchSite.id}), {removed:false});
  assert.deepEqual(await api("/api/history/search/remove", {clear:true}), {ok:true});
  assert.deepEqual(await api("/api/history/download/remove", {all:true}), {count:0});
  assert.deepEqual(await api("/api/history/download/setting", {enabled:false}), {enabled:false});
  for (const type of ["qBittorrent","Transmission"]) {
    const saved = await api("/api/downloaders", {type, name:type+" CI", address:"http://client.invalid", enabled:false, username:"fixture", password:fixturePassword});
    assert.ok(saved.ok && saved.id);
  }
}
await api("/api/sites", {siteId:keyedSite.id,allowSearch:false,offline:true});
const listedSites = await api("/api/sites");
assert.ok(listedSites.find(row=>row.id===keyedSite.id)?.configuredFields.includes("token"), "Saved Token did not survive");
assert.ok(!JSON.stringify(listedSites).includes(fixtureToken), "Site settings returned a secret");
assert.ok((await api("/api/sites")).some(row=>row.id===site.id && row.offline && !row.allowSearch));
assert.deepEqual(await api("/api/search",{keyword:"offline fixture"}), {sites:[],results:[]});
const clients = await api("/api/downloaders");
assert.deepEqual(clients.map(c=>c.type).sort(), ["Transmission","qBittorrent"]);
assert.ok(clients.every(c => c.hasPassword && !c.enabled));
assert.ok(!JSON.stringify(clients).includes(fixturePassword));
const cached = await api("/api/user-data");
assert.ok(cached.sites.some(row => row.siteId === keyedSite.id && row.status === "offline"));
const refreshed = await api("/api/user-data/refresh", {siteId:keyedSite.id});
assert.equal(refreshed.sites[0].status, "offline");
const backup = await api("/api/backup");
assert.ok(backup.sites.length > 0 && backup.sites.every(row => Object.keys(row).sort().join() === "allowSearch,id,offline"));
const preview = await api("/api/backup/preview", backup);
assert.equal(preview.unchanged, backup.sites.length);
assert.deepEqual(await api("/api/backup/restore", backup), preview);
assert.ok((await api("/api/sites")).find(row=>row.id===keyedSite.id).configuredFields.includes("token"));
console.log("8080 login, live native bridge, site credentials, offline search, statistics, downloader configuration and backup merge verified.");
