import test from "node:test";
import assert from "node:assert/strict";
import { cloudSettings, cookiesForSites, parseCookieHeader } from "../src/entries/background/utils/webCookies.ts";

const tracker = new URL("https://tracker.example/");

test("manual Cookie headers stay on the selected host and preserve equals signs in values", () => {
  assert.deepEqual(parseCookieHeader("id=1; session=x=y", tracker), [
    { name: "id", value: "1", url: tracker.origin, path: "/", secure: true, httpOnly: true },
    { name: "session", value: "x=y", url: tracker.origin, path: "/", secure: true, httpOnly: true },
  ]);
  for (const bad of ["foo", "foo=x\r\nX:y", "foo=1; foo=2", "a=b; bad@name=y"]) {
    assert.throws(() => parseCookieHeader(bad, tracker));
  }
});

test("cloud sync filters by the individual cookie's domain, validates expiry and retains scope", () => {
  const base = { name: "id", value: "first", domain: ".tracker.example", path: "/account", httpOnly: true };
  const hosts = new Map([[tracker.hostname, tracker]]);
  const chosen = cookiesForSites(
    {
      "tracker.example": [
        base,
        { ...base, value: "second", expirationDate: 4000, sameSite: "strict" },
        { ...base, domain: "tracker.example.evil.test" },
        { ...base, domain: "example" },
        { ...base, name: "old", expirationDate: 1 },
        { ...base, name: "partition", partitionKey: {} },
      ],
    },
    hosts,
    2_000_000,
  );
  assert.deepEqual(chosen, [
    {
      name: "id",
      value: "second",
      url: tracker.origin,
      path: "/account",
      secure: true,
      httpOnly: true,
      sameSite: "strict",
      expirationDate: 4000,
    },
  ]);
});

test("cloud settings retain an HTTPS deployment prefix and reject credentials embedded in the URL", () => {
  const config = { address: "https://nas.example/cloud", uuid: "test_1", password: "test-value" };
  assert.equal(cloudSettings(config).address, "https://nas.example/cloud/");
  for (const address of ["http://nas.example/cloud", "https://u:p@nas.example/", "https://nas.example/?key=x"]) {
    assert.throws(() => cloudSettings({ ...config, address }));
  }
  assert.throws(() => cloudSettings({ ...config, uuid: "../other" }));
});
