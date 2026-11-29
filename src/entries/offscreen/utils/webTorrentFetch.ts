import { AxiosError, type AxiosAdapter, type AxiosRequestConfig } from "axios";
import parseTorrent from "parse-torrent";
import type { getSite, ITorrent } from "@ptd/site";
import { axios } from "@ptd/site/utils/adapter";
import { maxTorrentBytes } from "../../../../web-server/downloader-model.mjs";
import { scopedUrl } from "../../../../web-server/torrent-scope.mjs";

async function limitedBytes(response: Response) {
  if (!response.body || Number(response.headers.get("content-length")) > maxTorrentBytes) {
    await response.body?.cancel();
    throw new Error();
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxTorrentBytes) {
      await reader.cancel();
      throw new Error();
    }
    parts.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

// Both the site's intermediate token/detail lookup and the final file request go
// through the same origin check. Preserve the native site's encodings and headers.
function siteAdapter(base: string, origins: Set<string>, signal: AbortSignal, transport: typeof fetch): AxiosAdapter {
  const request: AxiosAdapter = async (config) => {
    const url = scopedUrl(axios.getUri(config), base, origins);
    const method = (config.method ?? "GET").toUpperCase();
    if (!["GET", "POST"].includes(method)) throw new Error();
    const headers = new Headers();
    for (const [name, value] of config.headers) if (typeof value === "string") headers.set(name, value);
    if (config.data instanceof FormData) headers.delete("Content-Type");
    const response = await transport(url, {
      method,
      headers,
      body: method === "GET" ? undefined : config.data,
      credentials: "include",
      redirect: "error",
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error();
    }
    const bytes = await limitedBytes(response);
    let data: unknown = bytes.buffer;
    if (config.responseType !== "arraybuffer") {
      const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(response.headers.get("content-type") ?? "")?.[1] || "utf-8";
      const text = new TextDecoder(charset).decode(bytes);
      if (config.responseType === "document") {
        const doc = new DOMParser().parseFromString(text, "text/html");
        const element = doc.createElement("base");
        element.href = url;
        doc.head.prepend(element);
        data = doc;
      } else data = config.responseType === "json" ? JSON.parse(text) : text;
    }
    return {
      data,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers),
      config,
      request: { responseURL: url },
    };
  };
  return async (config) => {
    try {
      return await request(config);
    } catch {
      // The native header interceptor needs the config to remove its temporary rule.
      throw new AxiosError("站点文件请求失败", AxiosError.ERR_NETWORK, config);
    }
  };
}

export async function resolveTorrentFile(
  site: Awaited<ReturnType<typeof getSite<"public">>>,
  torrent: ITorrent,
  base: string,
  origins: Set<string>,
  transport: typeof fetch = fetch,
) {
  const adapter = siteAdapter(base, origins, AbortSignal.timeout(30000), transport);
  const nativeRequest = site.request.bind(site);
  site.request = <T>(request: AxiosRequestConfig, checkLogin = true) =>
    nativeRequest<T>({ ...request, adapter }, checkLogin);
  const download = await site.getTorrentDownloadRequestConfig(torrent);
  const resolved = scopedUrl(axios.getUri({ ...download, baseURL: download.baseURL ?? base }), base, origins);
  const response = await axios.request<ArrayBuffer>({
    ...download,
    baseURL: undefined,
    url: resolved,
    params: undefined,
    responseType: "arraybuffer",
    adapter,
  });
  const bytes = new Uint8Array(response.data);
  if (bytes[0] !== 100 || bytes.at(-1) !== 101) throw new Error();
  const parsed = await parseTorrent(bytes);
  if (!parsed.infoHash || !parsed.files?.length) throw new Error();
  const parts = [];
  // Divisible by three so encoded slices can be concatenated without interior padding.
  for (let start = 0; start < bytes.length; start += 12288) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(start, start + 12288))));
  }
  return { size: bytes.length, encoded: parts.join("") };
}
