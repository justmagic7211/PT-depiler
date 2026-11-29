import { cp, readFile, writeFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";

// Public SPKI only. Keeping this key stable keeps the dedicated profile's
// extension ID (and its stored configuration) stable across installations.
const key = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz/rDeaZ9pSKYj54kCtaIiF+S3VSk6apVnrnmv3rODtginq3W795IxKttP2SPNIu0CFj53Wn18eqglgmOyQxQFuxFrsHhUtlz69zTr98IxWESS33eo5IdXHXVX9o45j3gz0eLWGbJyCJ5gOce3/zIjSWvg7tNZHbDtvqm3UwSlfpMIijSM1ywHLSCWjVbncYatDjcg3+y0vhUEK8/bLrvlOr5ExBSzngJsdoXI4rnuDPDskSkjE6P0Ku1muJjHblFaiXSG6BBNLRVatd3cNPmp3/S1UGGHYvBRJHu0t5dPEvMlzNYj9e/pLTzcB0Wc/OoyXTtG9O2KOOmlzXQHaik1wIDAQAB";
const id = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32)
  .replace(/[0-9a-f]/g, n => String.fromCharCode(97 + parseInt(n, 16)));
const original = new URL("../dist-chrome/", import.meta.url);
const dest = new URL("../dist-bridge/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", original), "utf8"));
if (manifest.manifest_version !== 3 || !manifest.background?.service_worker) throw Error("Expected Chrome MV3 build");
manifest.key = key;
manifest.permissions = [...new Set([...manifest.permissions, "nativeMessaging"])];
manifest.optional_permissions = (manifest.optional_permissions ?? []).filter(p => p !== "nativeMessaging");
await rm(dest, { recursive: true, force: true });
await cp(original, dest, { recursive: true });
await writeFile(new URL("manifest.json", dest), JSON.stringify(manifest, null, 2));
const host = {name: "com.ptd.native", description: "PT-depiler Web", path: "/usr/local/bin/ptd-host",
  type: "stdio", allowed_origins: [`chrome-extension://${id}/`]};
await writeFile(new URL("../dist-bridge-host.json", import.meta.url), JSON.stringify(host, null, 2));
console.log("Web bridge extension ID:", id);
