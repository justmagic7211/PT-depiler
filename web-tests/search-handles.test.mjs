import assert from "node:assert/strict";
import test from "node:test";
import { resultLimit, SearchHandles } from "../web-server/torrent-scope.mjs";

function page(cache, site, start = 1, count = resultLimit) {
  const base = "https://" + site + ".example/";
  // Exercise the full batch with long valid download URLs as well as titles trimmed for display.
  const items = Array.from({ length: count }, (_, i) => ({
    site, id: start + i, title: "t".repeat(320),
    url: base + "details.php?id=" + (start + i), link: base + "download?id=" + (start + i) + "&sig=" + "a".repeat(3800),
  }));
  return cache.project(site, [base], items);
}

test("five full site batches all retain their handles, including after another site refreshes", () => {
  const cache = new SearchHandles();
  const batches = ["alpha", "beta", "gamma", "delta", "epsilon"].map((site) => [site, page(cache, site)]);
  for (const [site, rows] of batches) {
    assert.equal(rows.length, 200);
    for (const row of rows) {
      assert.equal(cache.get(site, row.downloadHandle)?.id, row.id);
      assert.equal(row.title.length, 256);
    }
  }
  const replacement = page(cache, "alpha", 1001);
  for (const row of replacement) assert.equal(cache.get("alpha", row.downloadHandle)?.id, row.id);
  for (const [site, rows] of batches.slice(1)) {
    for (const row of rows) assert.equal(cache.get(site, row.downloadHandle)?.id, row.id);
  }
});

test("a low per-site limit can retire previous results but never displaces part of the current batch", () => {
  const cache = new SearchHandles(2);
  const first = page(cache, "alpha", 1, 2);
  const largePage = page(cache, "alpha", 3, resultLimit + 1);
  assert.equal(largePage.length, resultLimit);
  for (const row of first) assert.equal(cache.get("alpha", row.downloadHandle), undefined);
  for (const row of largePage) assert.equal(cache.get("alpha", row.downloadHandle)?.id, row.id);
  const smallPage = page(cache, "alpha", 500, 1);
  assert.equal(cache.get("alpha", smallPage[0].downloadHandle)?.id, 500);
  assert.equal(cache.get("alpha", largePage[0].downloadHandle), undefined);
});

test("later searches neither extend a previous handle's expiry nor change its site", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const cache = new SearchHandles(3, 100);
  const [early] = page(cache, "alpha", 1, 1);
  t.mock.timers.tick(50);
  const [later] = page(cache, "alpha", 2, 1);
  const [other] = page(cache, "beta", 3, 1);
  t.mock.timers.tick(50);
  assert.equal(cache.get("alpha", early.downloadHandle), undefined);
  assert.equal(cache.get("alpha", later.downloadHandle)?.id, 2);
  assert.equal(cache.get("beta", later.downloadHandle), undefined);
  assert.equal(cache.get("beta", other.downloadHandle)?.id, 3);
  t.mock.timers.tick(50);
  page(cache, "gamma", 1, 1);
  assert.equal(cache.get("alpha", later.downloadHandle), undefined);
  assert.equal(cache.get("beta", other.downloadHandle), undefined);
});
