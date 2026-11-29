// Run inside the isolated CI container with PTD_PROXY_SERVER=http://127.0.0.1:18777.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
const proxy = createServer((_req, res) => res.writeHead(403).end());
let observed = false;
proxy.on("connect", (req, socket) => {
  if (req.url === "cookiecloud.ptd.test:443") observed = true;
  socket.on("error", () => {});
  socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
});
proxy.listen(18777, "127.0.0.1");
await once(proxy, "listening");
try {
  const base = "http://127.0.0.1:8080";
  let csrf, cookie;
  const post = (path, body) => fetch(base + path, {
    method: "POST", headers: { origin:base, "content-type":"application/json", ...(cookie && {cookie, "x-csrf-token": csrf}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
  const login = await post("/api/login", { password:process.env.PTD_ADMIN_PASSWORD });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  csrf = (await login.json()).csrf;
  assert.equal((await post("/api/cookiecloud", { address:"https://cookiecloud.ptd.test/",uuid:"test",password:"fixture-only" })).status, 200);
  const res = await post("/api/cookiecloud/sync", {});
  assert.equal(res.status, 503);
  assert.ok(observed, "The dedicated browser must submit its CookieCloud connection to the local fixture proxy");
  console.log("Verified configured proxy on the running browser's CookieCloud request.");
} finally {
  proxy.closeAllConnections();
  await new Promise(resolve => proxy.close(resolve));
}
