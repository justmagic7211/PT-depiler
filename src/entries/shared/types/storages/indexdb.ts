/**
 * 存放一些不需要持久化（丢失没有关系的）的结构性数据，包括：
 * 1. 种子列表页面的多媒体数据
 * 2. 种子下载记录
 */

import type { DBSchema } from "idb";
import type { ISocialInformation } from "@ptd/social";
import type { TSiteID as TSiteKey } from "@ptd/site";

import type { ITorrentDownloadMetadata, TTorrentDownloadKey } from "../common/download.ts";

export interface IPtdDBSchemaV1 extends DBSchema {
  social_information: {
    key: string;
    value: ISocialInformation;
  };
}

export interface IPtdDBSchemaV2 extends IPtdDBSchemaV1 {
  download_history: {
    key: TTorrentDownloadKey;
    value: ITorrentDownloadMetadata;
  };
}

export interface IPtdDBSchema extends IPtdDBSchemaV2 {
  download_history: IPtdDBSchemaV2["download_history"] & {
    indexes: { byTime: [number, number] };
  };
  web_download_history: {
    key: string;
    value: {
      id: string;
      downloadAt: number;
      title: string;
      siteId: string;
      downloaderId: string;
      downloaderName: string;
      status: "unknown" | "sent" | "duplicate" | "failed";
      operation?: string;
    };
    indexes: { byTime: [number, string]; byOperation: string };
  };
  favicon: {
    key: TSiteKey;
    value: string;
  };
}
