import { ptdIndexDb } from "../adapter/indexdb.ts";
import { runHistoryAction } from "./webDownloadHistoryStore.ts";

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (
    msg?.type !== "web-download-history" ||
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    sender.url !== chrome.runtime.getURL("src/entries/background/main.js")
  )
    return;
  ptdIndexDb
    .then((db) => runHistoryAction(db, msg.action, msg.data))
    .then(respond, () => respond({ error: "history" }));
  return true;
});
