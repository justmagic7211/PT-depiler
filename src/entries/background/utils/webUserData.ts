import type { ISiteUserConfig, IUserInfo } from "@ptd/site";
import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import { EResultParseStatus as Parse } from "@ptd/site/types/base";
import { sendMessage } from "@/messages.ts";
import { extStorage } from "@/storage.ts";

const parseStates: Partial<Record<Parse, string>> = {
  [Parse.passParse]: "skipped",
  [Parse.CFBlocked]: "blocked",
  [Parse.needLogin]: "needLogin",
  [Parse.noResults]: "empty",
  [Parse.noUserInput]: "needInput",
};

function skipReason(siteId: string, config: ISiteUserConfig) {
  const site = siteMetadataIndex[siteId];
  if (site.isDead || config.isOffline) return "offline";
  if (site.type !== "private" || !site.hasUserInfo) return "unsupported";
  if (config.allowQueryUserInfo === false) return "disabled";
  return null;
}

function nonnegative(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function metrics(record: Partial<IUserInfo> | undefined) {
  const uploaded = nonnegative(record?.uploaded);
  const downloaded = nonnegative(record?.downloaded);
  const seeding = nonnegative(record?.seeding);
  let ratio = nonnegative(record?.ratio);
  if (record?.ratio === -1 || record?.ratio === Infinity) ratio = -1;
  else if (ratio === null && uploaded !== null && downloaded !== null) {
    ratio = downloaded ? uploaded / downloaded : uploaded ? -1 : null;
  }
  const time = record?.updateAt;
  return {
    uploaded,
    downloaded,
    ratio,
    seeding: Number.isSafeInteger(seeding) ? seeding : null,
    updatedAt: typeof time === "number" && Number.isSafeInteger(time) && time > 0 && time <= 8.64e15 ? time : null,
  };
}

function hasMetrics(record?: Partial<IUserInfo>) {
  const { uploaded, downloaded, ratio, seeding } = metrics(record);
  return [uploaded, downloaded, ratio, seeding].some((n) => n !== null);
}

function savedRow(siteId: string, skip: string | null, last?: IUserInfo, history?: Record<string, IUserInfo>) {
  let snapshot = last?.status === Parse.success && hasMetrics(last) ? last : undefined;
  if (!snapshot && history) {
    // The date key is local calendar time, while updateAt retains the actual refresh time.
    for (const record of Object.values(history)) {
      if (
        record?.status === Parse.success &&
        hasMetrics(record) &&
        (!snapshot || record.updateAt > snapshot.updateAt)
      ) {
        snapshot = record;
      }
    }
  }
  let status = snapshot ? "ok" : "empty";
  if (last)
    status =
      last.status === Parse.success ? (hasMetrics(last) ? "ok" : "empty") : (parseStates[last.status] ?? "failed");
  return { siteId, status: skip ?? status, ...metrics(snapshot) };
}

export async function webUserData() {
  const metadata = await extStorage.getItem("metadata");
  const sites = Object.entries(metadata?.sites ?? {}).filter(([siteId]) => Object.hasOwn(siteMetadataIndex, siteId));
  // Older profiles and failed latest attempts may only have useful metrics in daily history.
  // Read that storage once for the whole list, never send it across the native bridge.
  const needsHistory = sites.some(([id]) => {
    const last = metadata?.lastUserInfo?.[id];
    return last?.status !== Parse.success || !hasMetrics(last);
  });
  const history = needsHistory ? await extStorage.getItem("userInfo") : undefined;
  return sites.map(([id, config]) => savedRow(id, skipReason(id, config), metadata?.lastUserInfo?.[id], history?.[id]));
}

export async function webRefreshUserData({ siteId }: Record<string, unknown>) {
  const metadata = await extStorage.getItem("metadata");
  if (
    typeof siteId !== "string" ||
    !Object.hasOwn(siteMetadataIndex, siteId) ||
    !metadata?.sites ||
    !Object.hasOwn(metadata.sites, siteId)
  )
    throw new Error("站点尚未配置。");

  const skip = skipReason(siteId, metadata.sites[siteId]);
  let last = metadata.lastUserInfo?.[siteId];
  let failed = false;
  if (!skip) {
    try {
      last = await sendMessage("getSiteUserInfoResult", siteId);
    } catch {
      // Site errors may contain URLs or credentials. Only send the public status.
      failed = true;
    }
  }
  const history =
    last?.status === Parse.success && hasMetrics(last) ? undefined : await sendMessage("getSiteUserInfo", siteId);
  const row = savedRow(siteId, skip, last, history);
  if (failed) row.status = "failed";
  return row;
}
