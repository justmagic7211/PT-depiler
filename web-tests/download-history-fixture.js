import { openDB } from "idb";
import { openPtdDatabase } from "../src/entries/offscreen/adapter/indexdb.ts";
import { runHistoryAction } from "../src/entries/offscreen/utils/webDownloadHistoryStore.ts";

function expect(condition, message) {
  if (!condition) throw new Error("Download history fixture: " + message);
}
export async function verifyDownloadHistoryDb() {
  const name = "ptd-history-fixture-" + crypto.randomUUID();
  const marker = "private-fixture-value";
  const old = await openDB(name, 3, {
    upgrade(db) {
      db.createObjectStore("social_information");
      db.createObjectStore("download_history", { keyPath: "id", autoIncrement: true });
      db.createObjectStore("favicon");
    },
  });
  const original = {
    siteId: "site",
    downloaderId: "local",
    downloadStatus: "completed",
    downloadAt: Date.now(),
    title: "Legacy",
    link: marker,
    torrent: { link: marker },
    downloadRequestConfig: { headers: { Authorization: marker } },
    addTorrentResult: { message: marker },
    errorMessage: marker,
  };
  const initial = old.transaction("download_history", "readwrite");
  for (let i = 0; i < 52; i++) await initial.store.add(original);
  await initial.done;
  old.close();
  const db = await openPtdDatabase(name);
  const run = (action, data = {}) => runHistoryAction(db, action, data);
  const options = {
    title: "Web title",
    siteId: "site",
    downloaderId: "example",
    downloaderName: "Fixture",
    operation: "b".repeat(64),
  };
  try {
    const [a, b] = await Promise.all([run("begin", options), run("begin", options)]);
    const receipt = a.receipt || b.receipt;
    expect(!!receipt && (a.previous || b.previous) === "unknown", "concurrent begins shared a send");
    await run("finish", { receipt, status: "duplicate" });
    expect((await run("begin", options)).previous === "sent", "confirmed duplicate is stable");
    const first = await run("list");
    const second = await run("list", { cursor: first.next });
    const all = [...first.items, ...second.items];
    expect(first.items.length === 50 && second.items.length === 3 && !second.next, "merged pagination");
    expect(
      new Set(all.map((row) => row.id)).size === 53 && !JSON.stringify(all).includes(marker),
      "safe legacy projection",
    );
    expect(all.find((row) => row.id === "w:" + receipt)?.status === "duplicate", "Web status preserved");
    const removal = await run("remove", { ids: ["n:1", "w:" + receipt] });
    expect(removal.count === 2, "mixed source batch deletion");
    await run("finish", { receipt, status: "sent" });
    expect((await db.count("web_download_history")) === 0, "late delivery does not recreate deleted history");
    const failed = await run("begin", options);
    await run("finish", { receipt: failed.receipt, status: "failed" });
    expect(!!(await run("begin", options)).receipt, "a definite failure permits another attempt");
    expect((await run("remove", { all: true })).count === 53, "clear counts both tables");
    expect((await run("list")).items.length === 0, "clear leaves no entries");
  } finally {
    db.close();
  }
}
