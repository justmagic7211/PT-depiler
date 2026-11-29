import Piggo, { siteMetadata as piggo } from "../src/packages/site/definitions/piggo.ts";
import HDArea, { siteMetadata as hdarea } from "../src/packages/site/definitions/hdarea.ts";
import MTeam, { siteMetadata as mteam } from "../src/packages/site/definitions/mteam.ts";
import { resolveTorrentFile } from "../src/entries/offscreen/utils/webTorrentFetch.ts";
import { SearchHandles, siteOrigins } from "../web-server/torrent-scope.mjs";

// A complete, synthetic v1 torrent containing one one-byte file.
const metainfo = "d4:infod6:lengthi1e4:name7:fixture12:piece lengthi16384e6:pieces20:01234567890123456789ee";
const token = "synthetic-piggo-token";
const signature = "synthetic-torrent-signature";

export async function verifyDownloaderFiles() {
  for (const id of ["piggo", "hdarea"]) {
    const base = id === "piggo" ? "https://piggo.me/" : "https://hdarea.club/";
    const url = base + "details.php?id=42";
    const link = id === "piggo" ? undefined : base + "download.php?id=42&passkey=" + signature;
    const native =
      id === "piggo"
        ? new Piggo(piggo, { url: base, inputSetting: { token } })
        : new HDArea(hdarea, { url: base, inputSetting: { apikey: "fixture-key" } });
    const handles = new SearchHandles();
    const [publicRow] = handles.project(id, [base], [{ site: id, id: 42, title: "Fixture", url, link }]);
    const torrent = handles.get(id, publicRow.downloadHandle);
    if (!torrent || JSON.stringify(publicRow).includes(signature)) throw new Error("Invalid public result");
    const signed = base + "download.php?id=42&passkey=" + signature;
    let count = 0;
    const file = await resolveTorrentFile(native, torrent, base, siteOrigins(id, [base]), async (target, init) => {
      count++;
      if (init.redirect !== "error") throw new Error("Site followed a redirect");
      if (id === "piggo" && count === 1) {
        if (
          target !== "https://api.piggo.me/v1/api/torrents/42/download-link" ||
          init.method !== "POST" ||
          init.headers.get("Authorization") !== "Bearer " + token
        )
          throw new Error("Piggo signing request mismatch");
        return Response.json({ code: 0, data: { url: signed } });
      }
      if (
        target !== signed ||
        init.method !== "GET" ||
        init.headers.has("Authorization") ||
        init.headers.has("X-API-Key")
      )
        throw new Error("Torrent download sent incorrect credentials");
      return new Response(metainfo, { headers: { "Content-Type": "application/x-bittorrent" } });
    });
    if (count !== (id === "piggo" ? 2 : 1) || atob(file.encoded) !== metainfo)
      throw new Error("Torrent transfer mismatch");
  }
  const base = "https://kp.m-team.cc/";
  const torrent = { site: "mteam", id: 42, title: "Fixture", url: base + "detail/42" };
  const origins = siteOrigins("mteam", [base]);
  for (const scenario of ["success", "token failure", "foreign link"]) {
    const installed = [];
    const removed = [];
    globalThis.observeFixtureMessage = (method, data) => {
      if (method === "updateDNRSessionRules") installed.push(data.rule.id);
      if (method === "removeDNRSessionRuleById") removed.push(data);
    };
    let calls = 0;
    let file;
    try {
      const site = new MTeam(mteam, { url: base, inputSetting: { token: "fixture-mteam-key" } });
      file = await resolveTorrentFile(site, torrent, base, origins, async (url, init) => {
        calls++;
        if (init.redirect !== "error") throw new Error("Missing redirect constraint");
        if (calls === 1) {
          if (
            url !== "https://api.m-team.cc/api/torrent/genDlToken" ||
            init.method !== "POST" ||
            init.headers.get("x-api-key") !== "fixture-mteam-key"
          )
            throw new Error("M-Team signing request mismatch");
          if (scenario === "token failure") return new Response("denied", { status: 403 });
          return Response.json({
            code: "0",
            message: "SUCCESS",
            data: scenario === "foreign link" ? "https://untrusted.invalid/file" : base + "download/42",
          });
        }
        if (url !== base + "download/42" || init.headers.has("x-api-key"))
          throw new Error("Unexpected M-Team download");
        return new Response(metainfo);
      });
    } catch (e) {
      if (scenario === "success") throw e;
    } finally {
      delete globalThis.observeFixtureMessage;
    }
    if (
      installed.length !== 1 ||
      removed.length !== 1 ||
      installed[0] !== removed[0] ||
      (scenario === "success" ? calls !== 2 || atob(file.encoded) !== metainfo : calls !== 1 || file)
    )
      throw new Error("M-Team file or temporary header cleanup failed: " + scenario);
  }
}
