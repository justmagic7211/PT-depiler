import NexusPHP, { SchemaMetadata as nexus } from "../src/packages/site/schemas/NexusPHP.ts";
import Unit3D, { SchemaMetadata as unit } from "../src/packages/site/schemas/Unit3D.ts";
import Gazelle, { SchemaMetadata as gazelle } from "../src/packages/site/schemas/Gazelle.ts";
import { axios } from "../src/packages/site/utils/adapter.ts";
import { EResultParseStatus } from "../src/packages/site/types/base.ts";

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
  return verified.join(", ");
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
