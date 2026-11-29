import Piggo, { siteMetadata } from "../src/packages/site/definitions/piggo.ts";
import { EResultParseStatus } from "../src/packages/site/types/base.ts";
import { restoreSecureLink } from "../src/packages/site/utils.ts";
import { axios } from "../src/packages/site/utils/adapter.ts";
import { pickSiteMetadataIndexEntry } from "../src/packages/site/utils/metadataIndex.ts";

export async function verifyPiggo() {
  const fields = pickSiteMetadataIndexEntry(siteMetadata).inputFields;
  if (fields?.length !== 1 || fields[0].name !== "token" || !fields[0].required) {
    throw new Error("Piggo is missing its required token field");
  }

  const token = "synthetic-piggo-fixture-value";
  const url = "https://tracker.fixture.invalid/";
  const api = restoreSecureLink("uggcf://ncv.cvttb.zr/");
  const transport = axios.defaults.adapter;
  let requests = 0;
  try {
    axios.defaults.adapter = async (config) => {
      requests++;
      const target = new URL(config.url, config.baseURL);
      const body = JSON.parse(config.data);
      if (
        target.href !== new URL("v1/api/torrents", api).href ||
        config.method !== "post" ||
        config.headers.get("Authorization") !== `Bearer ${token}` ||
        body.q !== "Fixture" ||
        config.data.includes(token) ||
        JSON.stringify(config.params ?? {}).includes(token)
      ) {
        throw new Error("Piggo search request does not match its authenticated JSON API");
      }
      return {
        config,
        status: 200,
        statusText: "OK",
        headers: {},
        request: {},
        data: { code: 0, data: { items: [{ id: 42, name: "Fixture", page_url: url + "detail/42", seeders: 17 }] } },
      };
    };
    // No requests leave the fixture, so the live site's rate-limit delay is unnecessary here.
    const entry = { requestDelay: 0 };
    const missing = await new Piggo(siteMetadata, { url }).getSearchResult("Fixture", entry);
    if (requests !== 0 || missing.status !== EResultParseStatus.noUserInput) {
      throw new Error("Piggo must ask for the missing token before sending a request");
    }
    const site = new Piggo(siteMetadata, { url, inputSetting: { token } });
    const result = await site.getSearchResult("Fixture", entry);
    const row = result.data[0];
    if (
      requests !== 1 ||
      result.status !== EResultParseStatus.success ||
      result.data.length !== 1 ||
      String(row.id) !== "42" ||
      row.title !== "Fixture" ||
      row.seeders !== 17 ||
      JSON.stringify(result).includes(token)
    ) {
      throw new Error("Piggo authenticated search fixture failed");
    }
  } finally {
    axios.defaults.adapter = transport;
  }
}
