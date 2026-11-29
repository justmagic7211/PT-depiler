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
if (process.env.PTD_SMOKE_MODE !== "restore") {
  assert.deepEqual(await api("/api/sites"), [], "Test requires a fresh profile");
  await api("/api/sites", {siteId:site.id,allowSearch:false,offline:true});
  assert.deepEqual(await api("/api/cookies", {siteId:site.id,cookies:"ptd_ci_fixture=example"}), {count:1});
  await api("/api/sites", {siteId:keyedSite.id,allowSearch:false,offline:true,inputSetting:{token:fixtureToken}});
}
await api("/api/sites", {siteId:keyedSite.id,allowSearch:false,offline:true});
const listedSites = await api("/api/sites");
assert.ok(listedSites.find(row=>row.id===keyedSite.id)?.configuredFields.includes("token"), "Saved Token did not survive");
assert.ok(!JSON.stringify(listedSites).includes(fixtureToken), "Site settings returned a secret");
assert.ok((await api("/api/sites")).some(row=>row.id===site.id && row.offline && !row.allowSearch));
assert.deepEqual(await api("/api/search",{keyword:"offline fixture"}), {sites:[],results:[]});
console.log("8080 login, live native bridge, write-only M-Team Token, catalog, configured site, and offline search verified.");
