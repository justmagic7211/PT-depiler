import NexusPHP, { SchemaMetadata as nexus } from "../src/packages/site/schemas/NexusPHP.ts";
import Unit3D, { SchemaMetadata as unit } from "../src/packages/site/schemas/Unit3D.ts";
import Gazelle, { SchemaMetadata as gazelle } from "../src/packages/site/schemas/Gazelle.ts";
import { axios } from "../src/packages/site/utils/adapter.ts";
import { EResultParseStatus } from "../src/packages/site/types/base.ts";
import MTeam, { siteMetadata as mteam } from "../src/packages/site/definitions/mteam.ts";
import { pickSiteMetadataIndexEntry } from "../src/packages/site/utils/metadataIndex.ts";
import { verifyPiggo } from "./piggo-fixture.js";
import { verifyHDArea } from "./hdarea-fixture.js";
import { verifyDownloaderFiles } from "./downloader-fixture.js";

const fixtures = [
  [
    NexusPHP,
    nexus,
    "NexusPHP",
    "search",
    `
    <table class="torrents"><thead><tr><th>Title</th><th><img class="seeders"></th></tr></thead>
    <tbody><tr><td><a href="details.php?id=42" title="Fixture release"><b>Fixture release</b></a>
    <a href="download.php?id=42"><img alt="download"></a></td><td>17</td></tr></tbody></table>`,
  ],
  [
    Unit3D,
    unit,
    "Unit3D",
    "name",
    `
    <div class="torrent-search--list__results"><table><tbody><tr>
    <td><a class="torrent-search--list__name" href="/torrents/42">Fixture release</a></td>
    <td class="torrent-search--list__seeders">17</td></tr></tbody></table></div>`,
  ],
  [
    Gazelle,
    gazelle,
    "Gazelle",
    "searchstr",
    `
    <table class="torrent_table"><tbody><tr><td>Title</td><td><img alt="Seeders"></td></tr>
    <tr class="torrent"><td><a href="torrents.php?id=42">Fixture release</a><span class="tags"></span>
    <span><a href="torrents.php?action=download&amp;id=42">DL</a></span></td><td>17</td></tr></tbody></table>`,
  ],
];

async function run() {
  const verified = [];
  for (const [Schema, schemaMetadata, name, queryKey, html] of fixtures) {
    const url = "https://fixture.invalid/";
    const site = new Schema({ ...schemaMetadata, id: name, name, type: "private", urls: [url] });
    let requested = false;
    axios.defaults.adapter = async (config) => {
      if (config.baseURL !== url || config.params?.[queryKey] !== "Fixture")
        throw new Error(name + ": invalid search request");
      requested = true;
      return {
        config,
        status: 200,
        statusText: "OK",
        headers: {},
        request: { responseURL: url },
        data: new DOMParser().parseFromString(html, "text/html"),
      };
    };
    const { data, status } = await site.getSearchResult("Fixture");
    const row = data[0];
    if (
      !requested ||
      status !== EResultParseStatus.success ||
      data.length !== 1 ||
      String(row.id) !== "42" ||
      row.site !== name ||
      row.title !== "Fixture release" ||
      row.seeders !== 17 ||
      new URL(row.url).origin !== new URL(url).origin
    ) {
      throw new Error(name + " unexpected parser result: " + JSON.stringify({ status, data }));
    }
    verified.push(name);
  }
  const fields = pickSiteMetadataIndexEntry(mteam).inputFields;
  if (fields?.length !== 1 || fields[0].name !== "token" || !fields[0].required)
    throw new Error("M-Team token metadata");
  const key = "synthetic-test-credential";
  // Fail the fixture if any request or user configuration gets printed with the API key.
  let exposed = false;
  for (const method of ["log", "debug", "error", "warn", "info"]) {
    console[method] = (...args) => {
      for (const arg of args) {
        try {
          if (JSON.stringify(arg)?.includes(key)) exposed = true;
        } catch {
          /* cyclic browser objects */
        }
      }
    };
  }
  // Normal web pages do not expose the extension enum used for the Origin header.
  globalThis.chrome ??= {};
  globalThis.chrome.declarativeNetRequest ??= { HeaderOperation: { SET: "set", REMOVE: "remove" } };
  const mt = new MTeam(mteam, { url: "https://www.fixture.invalid/", inputSetting: { token: key } });
  let seen = false;
  axios.defaults.adapter = async (config) => {
    if (
      config.headers.get("x-api-key") !== key ||
      config.baseURL !== "https://api.fixture.invalid/" ||
      config.method !== "post" ||
      config.url !== "/api/torrent/search"
    )
      throw new Error("M-Team search request mismatch");
    seen = true;
    return {
      config,
      status: 200,
      statusText: "OK",
      headers: {},
      request: {},
      data: { code: "0", message: "SUCCESS", data: { data: [] } },
    };
  };
  const mtResult = await mt.getSearchResult("Fixture");
  if (exposed || JSON.stringify(mtResult).includes(key)) throw new Error("M-Team exposed credentials");
  if (!seen) throw new Error("M-Team search transport did not receive the configured token");
  await verifyPiggo();
  await verifyHDArea();
  await verifyDownloaderFiles();
  return verified.concat("M-Team", "Piggo", "HDArea").join(", ");
}

const result = document.getElementById("result");
run().then(
  (names) => {
    result.textContent = names;
    result.dataset.status = "passed";
  },
  (error) => {
    result.textContent = String(error);
    result.dataset.status = "failed";
  },
);
