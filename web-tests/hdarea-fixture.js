import HDArea, { siteMetadata } from "../src/packages/site/definitions/hdarea.ts";
import { EResultParseStatus } from "../src/packages/site/types/base.ts";
import { axios } from "../src/packages/site/utils/adapter.ts";
import { pickSiteMetadataIndexEntry } from "../src/packages/site/utils/metadataIndex.ts";

// Exercise the production HDArea search path against an in-memory Torznab feed.
export async function verifyHDArea() {
  const fields = pickSiteMetadataIndexEntry(siteMetadata).inputFields ?? [];
  if (!fields.some((field) => field.name === "apikey" && field.required))
    throw new Error("HDArea API Key field missing");
  const origin = "https://hdarea-fixture.invalid/";
  const key = "synthetic-hdarea-read-key";
  const prepared = new HDArea(siteMetadata, { url: origin, inputSetting: { apikey: key } });
  const previous = axios.defaults.adapter;
  let requests = 0;
  let xml = `<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><item>
    <title>Fixture title</title><comments>${origin}details.php?id=17</comments>
    <torznab:attr name="size" value="4096"/><torznab:attr name="seeders" value="8"/>
  </item></channel></rss>`;
  axios.defaults.adapter = async (config) => {
    requests++;
    if (
      config.baseURL !== origin ||
      config.url !== "/torznab.php" ||
      config.method !== "get" ||
      config.params?.q !== "Fixture" ||
      config.params?.t !== "search" ||
      config.headers.get("X-API-Key") !== key ||
      JSON.stringify(config.params).includes(key)
    ) {
      throw new Error("Unexpected HDArea search request");
    }
    return {
      config,
      status: 200,
      statusText: "OK",
      headers: {},
      request: { responseURL: origin + "torznab.php" },
      data: new DOMParser().parseFromString(xml, "application/xml"),
    };
  };
  try {
    const result = await prepared.getSearchResult("Fixture");
    const row = result.data[0];
    if (
      requests !== 1 ||
      result.status !== EResultParseStatus.success ||
      row?.title !== "Fixture title" ||
      row.size !== 4096 ||
      String(row.id) !== "17" ||
      JSON.stringify(result).includes(key)
    ) {
      throw new Error("HDArea did not parse the offline Torznab result");
    }
    xml = '<error code="100" description="Invalid API Key"/>';
    if ((await prepared.getSearchResult("Fixture")).status !== EResultParseStatus.noUserInput) {
      throw new Error("HDArea did not report an invalid API Key");
    }
    const missing = new HDArea(siteMetadata, { url: origin });
    if ((await missing.getSearchResult("Fixture")).status !== EResultParseStatus.noUserInput || requests !== 2) {
      throw new Error("HDArea should request a key before attempting a search");
    }
  } finally {
    axios.defaults.adapter = previous;
  }
}
