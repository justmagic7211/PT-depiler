import assert from "node:assert/strict";
import test from "node:test";
import { proxyArgs } from "../deploy/proxy-args.mjs";

test("HTTP and SOCKS5 proxies preserve browser bypass rules as a single argument", () => {
  assert.deepEqual(proxyArgs(), []);
  assert.deepEqual(proxyArgs("http://lan-proxy:8080/", "localhost, <local>;*.home.arpa;10.0.0.0/8"), [
    "--proxy-server=http://lan-proxy:8080", "--proxy-bypass-list=localhost;<local>;*.home.arpa;10.0.0.0/8",
  ]);
  assert.deepEqual(proxyArgs("socks5://[::1]:1080"), ["--proxy-server=socks5://[::1]:1080"]);
  for (const value of ["socks4://localhost", "http://user:secret@host", "http://host/path", "http://host:99999", "http://host:0", "http://host --bad"]) {
    assert.throws(() => proxyArgs(value), /PTD_PROXY_SERVER/);
  }
  assert.throws(() => proxyArgs("http://proxy", "example --new-window"), /PTD_PROXY_BYPASS/);
});
