import { extStorage } from "@/storage.ts";
import { setupOffscreenDocument } from "./offscreen.ts";
import { onlyKeys, uuid } from "../../../../web-server/downloader-model.mjs";
import { historyCursor, historyLabel, historyRemove } from "../../../../web-server/download-history.mjs";

type Args = Record<string, unknown>;
async function saved() {
  return (await extStorage.getItem("config"))?.download?.saveDownloadHistory ?? true;
}
async function offscreen(action: string, data: Args) {
  await setupOffscreenDocument();
  const result = await chrome.runtime.sendMessage({ type: "web-download-history", action, data });
  if (!result || result.error) throw new Error("无法读写下载历史");
  return result;
}

export async function reserveDownloadHistory(
  siteId: string,
  handle: string,
  downloaderId: string,
  downloaderName: string,
  title: string,
) {
  if (!(await saved())) return {};
  // A durable idempotency key must never double as an authorization to send.
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode([siteId, handle, downloaderId].join("\0")),
  );
  const operation = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
  const result = await offscreen("begin", { siteId, downloaderId, downloaderName, title, operation });
  if (uuid(result.receipt)) return { receipt: String(result.receipt) };
  if (result.previous === "sent" || result.previous === "unknown") return { previous: String(result.previous) };
  throw new Error("无法确认下载历史记录");
}

export async function webDownloadHistory(input: Args) {
  switch (input.action) {
    case "list": {
      if (!onlyKeys(input, ["action", "cursor"]) || (input.cursor !== undefined && !historyCursor(input.cursor))) break;
      const page = await offscreen("list", { cursor: input.cursor });
      const clients = (await extStorage.getItem("metadata"))?.downloaders ?? {};
      for (const item of page.items) {
        if (!item.downloaderName && Object.hasOwn(clients, item.downloaderId)) {
          item.downloaderName = historyLabel(clients[item.downloaderId].name, 80);
        }
      }
      return { ...page, enabled: await saved() };
    }
    case "remove": {
      const { action, ...selection } = input;
      return offscreen("remove", historyRemove(selection));
    }
    case "setting": {
      if (!onlyKeys(input, ["action", "enabled"]) || typeof input.enabled !== "boolean") break;
      const config = await extStorage.getItem("config");
      await extStorage.setItem("config", {
        ...config,
        download: { ...config?.download, saveDownloadHistory: input.enabled },
      } as NonNullable<typeof config>);
      return { enabled: input.enabled };
    }
    case "finish": {
      if (
        !onlyKeys(input, ["action", "receipt", "status"]) ||
        !uuid(input.receipt) ||
        !["sent", "duplicate", "failed", "unknown"].includes(String(input.status))
      )
        break;
      return offscreen("finish", { receipt: input.receipt, status: input.status });
    }
  }
  throw new Error("下载历史操作无效");
}
