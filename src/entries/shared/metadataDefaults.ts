import type { IMetadataPiniaStorageSchema } from "@/shared/types/storages/metadata.ts";

export function createMetadataDefaults(): IMetadataPiniaStorageSchema {
  return {
    sites: {},
    solutions: {},
    snapshots: {},
    downloaders: {},
    mediaServers: {},
    backupServers: {},

    defaultSolutionId: "default",
    defaultDownloader: {},

    lastSearchFilter: "",
    lastUserInfo: {},
    lastDownloader: {},
    lastKeepUpload: {},
    lastUserInfoAutoFlushAt: 0,

    siteHostMap: {},
    siteNameMap: {},
  };
}
